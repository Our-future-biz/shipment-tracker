import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CustomerSiteItem } from "@/hooks/useCustomerSites";
import type { ShipmentItem } from "@/hooks/useShipments";
import type { SalesQuoteData } from "@/app/sales/_lib/types";
import { businessMoment } from "@/lib/date";
import type { ConsignmentDetail } from "@/hooks/useTruckingConsignments";
import {
  consignmentFormProblems,
  customerPriceMissing,
  emptyConsignmentForm,
  fixedDayMissing,
  fixedDeliveryTime,
  formFromDetail,
  formFromQuote,
  formFromShipment,
  missingSellListNote,
  stopFromSite,
  toCreateRequest,
  toUpdateRequest,
  withLoad,
  withStop,
  windowDay,
  windowTime,
  withFixedDelivery,
  withWindowDay,
  withWindowTimes,
  type ConsignmentForm,
} from "./consignmentForm";

const TODAY = "2026-10-15";
const site = {
  id: "s1",
  label: "Sklad Brno",
  street: "Vídeňská 1",
  postcode: "602 00",
  city: "Brno",
  country: "CZ",
  avizaceName: "Petr",
  avizacePhone: "+420 600 000 000",
  loadingNotes: "Ramp 3",
} as CustomerSiteItem;

const valid = (): ConsignmentForm => ({
  ...emptyConsignmentForm("new", TODAY),
  customerId: "cust",
  pickup: { ...stopFromSite(site), siteId: null },
  delivery: { ...stopFromSite({ ...site, id: "s2", label: "Praha", postcode: "11000", city: "Praha" }) },
  load: { ...emptyConsignmentForm("new", TODAY).load, weightKg: 1200, palletPlaces: 2 },
});

describe("stopFromSite", () => {
  it("fills the address, the avizace contact and the loading notes", () => {
    expect(stopFromSite(site)).toMatchObject({ siteId: "s1", name: "Sklad Brno", postcode: "60200", contactPhone: "+420 600 000 000", avizaceRequired: true, notes: "Ramp 3" });
  });
});

describe("consignmentFormProblems", () => {
  it("accepts a complete new order", () => {
    expect(consignmentFormProblems(valid())).toEqual([]);
  });

  it("names what is missing", () => {
    const f = { ...valid(), customerId: null, load: { ...valid().load, weightKg: 0 }, delivery: { ...valid().delivery, postcode: "602" } };
    expect(consignmentFormProblems(f)).toEqual(["Pick the customer", "Delivery: postcode (PSČ) has 5 digits", "Weight (kg) is required"]);
  });

  it("asks for the job or the quote of its source", () => {
    expect(consignmentFormProblems({ ...valid(), source: "job" })).toContain("Pick the job");
    expect(consignmentFormProblems({ ...valid(), source: "quote" })).toContain("Pick the quote");
  });

  it("asks ADR details and a reason for an agreed price", () => {
    const f = { ...valid(), load: { ...valid().load, adr: true }, priceSource: "MANUAL" as const, manualTotal: 5000 };
    expect(consignmentFormProblems(f)).toEqual([
      "ADR: the UN number has 4 digits",
      "ADR: the class",
      "ADR: the proper shipping name",
      "ADR: the tunnel code, like D/E or C5000D (- for none)",
      "ADR: the quantity",
      "Agreed price: why the tariff is not used",
    ]);
  });

  it("takes the ADR document's details, and keeps ADR to FTL (Owl Council 3, C3, D28)", () => {
    const load = { ...valid().load, adr: true, adrUn: "1263", adrClass: "3", adrShippingName: "PAINT", adrTunnelCode: "(D/E)", adrQuantity: "480 l" };
    expect(consignmentFormProblems({ ...valid(), load })).toEqual([]);
    expect(consignmentFormProblems({ ...valid(), load, scope: "LTL" })).toContain("Dangerous goods (ADR) go FTL only");
  });
});

describe("ADR after Test Council fix step 3", () => {
  const adr = (over: Record<string, unknown> = {}) => ({ ...valid().load, adr: true, adrUn: "0336", adrClass: "1.4G", adrShippingName: "FIREWORKS", adrTunnelCode: "E", adrQuantity: "40 cartons", ...over });

  it("takes the tunnel codes of class 1, as the server does (S10-16)", () => {
    for (const code of ["B1000C", "c5000d", "(C5000D)", "B/D", "C/E", "-"]) expect(consignmentFormProblems({ ...valid(), load: adr({ adrTunnelCode: code }) })).toEqual([]);
    expect(consignmentFormProblems({ ...valid(), load: adr({ adrTunnelCode: "A/B" }) })).toEqual(["ADR: the tunnel code, like D/E or C5000D (- for none)"]);
  });

  it("one picked up without a service level still saves, and the level is sent as stored (Owl Council 4, K1)", () => {
    const none = { ...valid(), serviceLevel: null };
    expect(consignmentFormProblems(none)).toEqual(["Choose the service level"]);
    expect(consignmentFormProblems(none, { limited: true })).toEqual([]);
    expect(toUpdateRequest(none, 3, false).serviceLevel).toBeNull();
  });

  it("an older ADR load is saved as it stands after the pick-up; typing one detail asks for all three (S10-11)", () => {
    const older = adr({ adrShippingName: "", adrTunnelCode: "", adrQuantity: "" });
    expect(consignmentFormProblems({ ...valid(), load: older }, { limited: true })).toEqual([]);
    expect(consignmentFormProblems({ ...valid(), load: older })).toHaveLength(3);
    expect(consignmentFormProblems({ ...valid(), load: { ...older, adrQuantity: "4 drums" } }, { limited: true })).toEqual([
      "ADR: the proper shipping name",
      "ADR: the tunnel code, like D/E or C5000D (- for none)",
    ]);
  });
});

describe("requests", () => {
  it("creates a new domestic order without a job", () => {
    const req = toCreateRequest({ ...valid(), shipmentId: "ignored" });
    expect(req.shipmentId).toBeNull();
    expect(req.price).toEqual({ source: "TARIFF" });
    expect(req.delivery.postcode).toBe("11000");
  });

  it("sends an agreed price with its reason", () => {
    const req = toCreateRequest({ ...valid(), priceSource: "MANUAL", manualTotal: 5000, manualCurrency: "EUR", manualReason: " spot price " });
    expect(req.price).toEqual({ source: "MANUAL", total: 5000, currency: "EUR", reason: "spot price" });
  });

  // Review of the fixes: another department's job hides the sell price, so a half-filled agreed price left in the
  // form neither stops the booking nor reaches the server (the Internal tariff prices it, D20).
  it("neither checks nor sends the hidden sell price of another department's job", () => {
    const half = { ...valid(), priceSource: "MANUAL" as const, manualTotal: null, manualReason: "" };
    expect(consignmentFormProblems(half)).toEqual(expect.arrayContaining(["Agreed price: the total"]));
    expect(consignmentFormProblems(half, { internal: true })).toEqual([]);
    expect(consignmentFormProblems({ ...valid(), priceSource: "QUOTE", quoteNumber: null }, { internal: true })).toEqual([]);
    expect(toCreateRequest(half, true).price).toEqual({ source: "TARIFF" });
    expect(toUpdateRequest(half, 3, true, true)).toMatchObject({ price: { source: "TARIFF" }, reprice: true });
  });

  it("knows a Road consignment with no customer price, which may be priced after the pick-up", () => {
    expect(customerPriceMissing({ internal: false, sell: null })).toBe(true);
    expect(customerPriceMissing({ internal: false, sell: { internal: true } as ConsignmentDetail["sell"] })).toBe(true);
    expect(customerPriceMissing({ internal: false, sell: { source: "TARIFF" } as ConsignmentDetail["sell"] })).toBe(false);
    expect(customerPriceMissing({ internal: true, sell: null })).toBe(false);
  });

  it("updates without the job and customer, with the version and reprice", () => {
    const req = toUpdateRequest(valid(), 3, true);
    expect(req).toMatchObject({ version: 3, reprice: true });
    expect("shipmentId" in req).toBe(false);
    expect("customerId" in req).toBe(false);
  });

  // Mock test run F2: a changed agreed price is the new price, saved without "Price again".
  it("sends an edited agreed price as it reads, never with reprice", () => {
    const agreed = { ...valid(), priceSource: "MANUAL" as const, manualTotal: 13900, manualCurrency: "CZK" as const, manualReason: "Agreed by phone" };
    const req = toUpdateRequest(agreed, 3, true);
    expect(req).toMatchObject({ reprice: false, price: { source: "MANUAL", total: 13900, currency: "CZK", reason: "Agreed by phone" } });
    expect(toUpdateRequest({ ...valid(), priceSource: "QUOTE" }, 3, true).reprice).toBe(true);
  });

  it("sends FTL with the plain LTL defaults", () => {
    const req = toCreateRequest({ ...valid(), selfDelivered: true, lastMile: "PARTNER", partnerHaulierCustomerId: "p1" });
    expect(req).toMatchObject({ scope: "FTL", selfDelivered: false, lastMile: "OWN_RUN", partnerHaulierCustomerId: null });
  });

  it("sends the LTL choices; a partner only with the partner network", () => {
    const partner = toCreateRequest({ ...valid(), scope: "LTL", selfDelivered: true, lastMile: "PARTNER", partnerHaulierCustomerId: "p1" });
    expect(partner).toMatchObject({ scope: "LTL", selfDelivered: true, lastMile: "PARTNER", partnerHaulierCustomerId: "p1" });
    const own = toUpdateRequest({ ...valid(), scope: "LTL", lastMile: "OWN_RUN", partnerHaulierCustomerId: "p1" }, 2, false);
    expect(own).toMatchObject({ scope: "LTL", lastMile: "OWN_RUN", partnerHaulierCustomerId: null });
  });

  it("asks for the partner haulier of an LTL partner delivery", () => {
    expect(consignmentFormProblems({ ...valid(), scope: "LTL", lastMile: "PARTNER" })).toEqual(["Pick the partner haulier of the last mile"]);
    expect(consignmentFormProblems({ ...valid(), scope: "LTL", lastMile: "PARTNER", partnerHaulierCustomerId: "p1" })).toEqual([]);
  });
});

// Express fixed date had no field for the agreed day, so nothing was promised (User Council T4, Q13).
describe("Express fixed date", () => {
  const fixed = (over: Partial<ConsignmentForm> = {}): ConsignmentForm => ({ ...valid(), serviceLevel: "EXP_FIXED", pickupDate: "2026-10-16", ...over });
  // A Prague wall time, as the form keeps the windows.
  const at = (day: string, time: string) => businessMoment(day, time)!;

  it("asks for the fixed delivery date, not before the pick-up; the other levels don't", () => {
    expect(consignmentFormProblems(fixed())).toEqual(["Express fixed date: the fixed delivery date agreed with the customer"]);
    expect(consignmentFormProblems(fixed({ fixedDeliveryDate: "2026-10-15" }))).toEqual(["The fixed delivery date cannot be before the pick-up"]);
    expect(consignmentFormProblems(fixed({ fixedDeliveryDate: "2026-10-21" }))).toEqual([]);
    expect(consignmentFormProblems({ ...valid(), serviceLevel: "D1" })).toEqual([]);
  });

  it("after the pick-up an older consignment without the date still saves its notes", () => {
    expect(consignmentFormProblems(fixed(), { limited: true })).toEqual([]);
  });

  it("before the pick-up an older one without the date saves without it; a day typed is checked (mock council R24)", () => {
    expect(fixedDayMissing({ serviceLevel: "EXP_FIXED", promisedDate: null })).toBe(true);
    expect(fixedDayMissing({ serviceLevel: "EXP_FIXED", promisedDate: "2026-10-21" })).toBe(false);
    expect(fixedDayMissing({ serviceLevel: "D1", promisedDate: null })).toBe(false);
    expect(consignmentFormProblems(fixed(), { fixedDateMissingAllowed: true })).toEqual([]);
    expect(consignmentFormProblems(fixed({ fixedDeliveryDate: "2026-10-15" }), { fixedDateMissingAllowed: true })).toEqual(["The fixed delivery date cannot be before the pick-up"]);
  });

  it("refuses a delivery time window off the agreed day", () => {
    const f = fixed({ fixedDeliveryDate: "2026-10-21", delivery: { ...valid().delivery, windowFrom: at("2026-10-22", "08:00"), windowTo: null } });
    expect(consignmentFormProblems(f)).toEqual(["Delivery: the time window is not on the fixed delivery date"]);
    expect(consignmentFormProblems({ ...f, delivery: { ...f.delivery, windowFrom: at("2026-10-21", "08:00") } })).toEqual([]);
  });

  it("keeps an agreed time as the end of the Delivery time window, moving with the day", () => {
    let f = withFixedDelivery(fixed(), "2026-10-21", "14:00");
    expect(f.fixedDeliveryDate).toBe("2026-10-21");
    expect(f.delivery.windowTo).toBe(at("2026-10-21", "14:00"));
    expect(fixedDeliveryTime(f)).toBe("14:00");
    f = withFixedDelivery(f, "2026-10-23", fixedDeliveryTime(f));
    expect(f.delivery.windowTo).toBe(at("2026-10-23", "14:00"));
    f = withFixedDelivery(f, "2026-10-23", null);
    expect(f.delivery.windowTo).toBeNull();
    // The delivery's window is a from–to on the fixed date (user council T17): one typed for another
    // day moves onto it, its times kept, and is not cleared by a date without a time.
    const typed = withFixedDelivery(fixed({ delivery: { ...valid().delivery, windowFrom: at("2026-10-25", "08:00"), windowTo: at("2026-10-25", "10:00") } }), "2026-10-21", null);
    expect(typed.delivery.windowFrom).toBe(at("2026-10-21", "08:00"));
    expect(typed.delivery.windowTo).toBe(at("2026-10-21", "10:00"));
  });

  it("keeps a stop's time window as from–to times on the stop's day (user council T17)", () => {
    const stop = valid().pickup;
    expect(windowDay(stop)).toBeNull();
    const set = withWindowTimes(stop, "2026-10-20", "08:00", "12:30");
    expect(set).toMatchObject({ windowFrom: at("2026-10-20", "08:00"), windowTo: at("2026-10-20", "12:30") });
    expect(windowDay(set)).toBe("2026-10-20");
    expect([windowTime(set.windowFrom), windowTime(set.windowTo)]).toEqual(["08:00", "12:30"]);
    // An open end stays open; the day moves with the pick-up date, the times kept.
    expect(withWindowTimes(stop, "2026-10-20", null, "16:00")).toMatchObject({ windowFrom: null, windowTo: at("2026-10-20", "16:00") });
    expect(withWindowDay(set, "2026-10-22")).toMatchObject({ windowFrom: at("2026-10-22", "08:00"), windowTo: at("2026-10-22", "12:30") });
    expect(withWindowDay(set, "2026-10-20")).toBe(set);
    expect(withWindowDay(stop, "2026-10-22")).toBe(stop);
    expect(withWindowDay(set, null)).toBe(set);
  });

  it("sends the date only for Express fixed date, and reads it back from the promised date for Edit", () => {
    expect(toCreateRequest(fixed({ fixedDeliveryDate: "2026-10-21" })).fixedDeliveryDate).toBe("2026-10-21");
    expect(toUpdateRequest(fixed({ fixedDeliveryDate: "2026-10-21" }), 2, false).fixedDeliveryDate).toBe("2026-10-21");
    expect(toCreateRequest({ ...valid(), fixedDeliveryDate: "2026-10-21" }).fixedDeliveryDate).toBeNull();
    const detail = { ...toCreateRequest(valid()), scope: "FTL", serviceLevel: "EXP_FIXED", promisedDate: "2026-10-21", sell: null, load: valid().load } as unknown as ConsignmentDetail;
    expect(formFromDetail(detail).fixedDeliveryDate).toBe("2026-10-21");
    expect(formFromDetail({ ...detail, serviceLevel: "D1" }).fixedDeliveryDate).toBeNull();
  });

  it("keeps the pick-up time in Edit, so saving a note sends it back unchanged (TRC-0321)", () => {
    const detail = { ...toCreateRequest(valid()), scope: "FTL", serviceLevel: "D1", pickupTime: "14:00", sell: null, load: valid().load } as unknown as ConsignmentDetail;
    const form = formFromDetail(detail);
    expect(form.pickupTime).toBe("14:00");
    expect(toUpdateRequest(form, 2, false).pickupTime).toBe("14:00");
    expect(formFromDetail({ ...detail, pickupTime: null }).pickupTime).toBeNull();
  });
});

// The server prints the windows in Prague time: a browser in another zone typed "by 14:00" and the
// order printed "by 15:00" (London) or "by 16:00" (UTC). The times are Prague wall times wherever the viewer sits.
describe("time windows in a browser outside Prague", () => {
  let zone: string | undefined;
  beforeAll(() => {
    zone = process.env.TZ;
    process.env.TZ = "UTC";
  });
  afterAll(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });
  const fixed = (over: Partial<ConsignmentForm> = {}): ConsignmentForm => ({ ...valid(), serviceLevel: "EXP_FIXED", pickupDate: "2026-10-16", ...over });

  it("builds and reads the times as Prague's", () => {
    expect(new Date("2026-10-21T12:00:00Z").getHours()).toBe(12);
    const s = valid().delivery;
    expect(withWindowTimes(s, "2026-10-21", null, "14:00").windowTo).toBe("2026-10-21T12:00:00.000Z");
    expect(withWindowTimes(s, "2026-01-21", "08:00", null).windowFrom).toBe("2026-01-21T07:00:00.000Z");
    expect(windowTime("2026-10-21T12:00:00.000Z")).toBe("14:00");
    // 00:30 on 21 Oct in Prague is still 20 Oct in UTC.
    const late = { ...s, windowFrom: "2026-10-20T22:30:00.000Z", windowTo: null };
    expect(windowDay(late)).toBe("2026-10-21");
    expect(withWindowDay(late, "2026-10-22").windowFrom).toBe("2026-10-21T22:30:00.000Z");
  });

  it("keeps the fixed date's 'by' time on that Prague day", () => {
    const f = withFixedDelivery(fixed(), "2026-10-21", "14:00");
    expect(f.delivery.windowTo).toBe("2026-10-21T12:00:00.000Z");
    expect(fixedDeliveryTime(f)).toBe("14:00");
    expect(fixedDeliveryTime({ ...f, delivery: { ...f.delivery, windowTo: "2026-10-20T22:30:00.000Z" } })).toBe("00:30");
    expect(consignmentFormProblems(fixed({ fixedDeliveryDate: "2026-10-21", delivery: { ...valid().delivery, windowFrom: "2026-10-20T22:30:00.000Z" } }))).toEqual([]);
  });
});

describe("prefill", () => {
  it("takes a job's customer and its sites", () => {
    const shipment = { id: "sh1", jobNumber: "ECZ2026000001", customerId: "cust", customer: "ACME", pickupSiteId: "s1", pickupPostcode: null, deliverySiteId: null, deliveryPostcode: "11000", deliveryAddress: "Na Příkopě 1", consignee: "Shop", shipper: "", pickupAddress: "", pickupCountry: "CZ", deliveryCountry: "CZ", pickupDate: "2026-10-20" } as unknown as ShipmentItem;
    const f = formFromShipment(shipment, [site], TODAY);
    expect(f).toMatchObject({ shipmentId: "sh1", jobNumber: "ECZ2026000001", customerId: "cust", customerName: "ACME", pickupDate: "2026-10-20" });
    expect(f.pickup.name).toBe("Sklad Brno");
    expect(f.delivery).toMatchObject({ siteId: null, name: "Shop", street: "Na Příkopě 1", postcode: "11000", contactName: "", contactPhone: "", notes: "" });
  });

  it("gives the delivery stop the job's contact, telephone and notes, as approved Import Instructions left them (E5)", () => {
    const job = { id: "sh1", jobNumber: "CZLCL00000054", customerId: "cust", customer: "ACME", deliverySiteId: null, deliveryPostcode: "10200", deliveryAddress: "Sazečská 560/8", consignee: "Shop", deliveryCountry: "CZ", consigneeContact: "Petr Skladník", deliveryPhone: "+420 602 345 678", deliveryNotes: "Mon-Fri 08:00-14:00, ramp" };
    const f = formFromShipment(job as unknown as ShipmentItem, [], TODAY);
    expect(f.delivery).toMatchObject({ contactName: "Petr Skladník", contactPhone: "+420 602 345 678", notes: "Mon-Fri 08:00-14:00, ramp", avizaceRequired: false });
    // A site the job names with nobody to call takes the job's pair.
    const onSite = formFromShipment({ ...job, deliverySiteId: "s1" } as unknown as ShipmentItem, [{ ...site, avizaceName: "", avizacePhone: "", loadingNotes: "" } as CustomerSiteItem], TODAY);
    expect(onSite.delivery).toMatchObject({ siteId: "s1", contactName: "Petr Skladník", contactPhone: "+420 602 345 678", notes: "Mon-Fri 08:00-14:00, ramp" });
    // A site with its own avizace keeps it; its loading notes come first, the job's time window after them.
    const ownSite = formFromShipment({ ...job, deliverySiteId: "s1" } as unknown as ShipmentItem, [site], TODAY);
    expect(ownSite.delivery).toMatchObject({ contactName: "Petr", contactPhone: "+420 600 000 000", notes: "Ramp 3\nMon-Fri 08:00-14:00, ramp" });
  });

  it("takes the delivery's person and telephone as one pair, never the site's name with the job's number", () => {
    const job = { id: "sh1", jobNumber: "CZLCL00000054", customerId: "cust", customer: "ACME", deliverySiteId: "s1", deliveryPostcode: "10200", deliveryAddress: "Sazečská 560/8", consignee: "Shop", deliveryCountry: "CZ", consigneeContact: "Petr Skladník", deliveryPhone: "+420 602 345 678", deliveryNotes: "" };
    const nameOnly = formFromShipment(job as unknown as ShipmentItem, [{ ...site, avizacePhone: "" } as CustomerSiteItem], TODAY);
    expect(nameOnly.delivery).toMatchObject({ contactName: "Petr", contactPhone: "", notes: "Ramp 3" });
    const phoneOnly = formFromShipment(job as unknown as ShipmentItem, [{ ...site, avizaceName: "" } as CustomerSiteItem], TODAY);
    expect(phoneOnly.delivery).toMatchObject({ contactName: "", contactPhone: "+420 600 000 000" });
    // Notes the site already carries are not written twice.
    const same = formFromShipment({ ...job, deliveryNotes: "Ramp 3" } as unknown as ShipmentItem, [site], TODAY);
    expect(same.delivery.notes).toBe("Ramp 3");
  });

  it("takes a quote's road transport and books it at the quote's price", () => {
    const data = {
      customerId: "cust",
      customerName: "ACME",
      road: { fromSiteId: "s1", fromPostcode: "602 00", toSiteId: null, toPostcode: "110 00", pickupDate: "2026-10-01", pickupTime: null, scope: "FTL", pieces: 3, palletPlaces: 33, ldm: 13.6, weightKg: 24000, cbm: 0, extras: { adr: false, tailLift: true, avizace: false, timeWindow: false, b2c: false, nonStackable: false, waitingHours: 0, declaredValueCzk: null } },
      roadPricing: { serviceLevel: "D2" },
    } as unknown as SalesQuoteData;
    const f = formFromQuote("QCZ1", data, [site], TODAY);
    expect(f).toMatchObject({ quoteNumber: "QCZ1", serviceLevel: "D2", priceSource: "QUOTE", pickupDate: TODAY });
    expect(f.load).toMatchObject({ palletPlaces: 33, weightKg: 24000, tailLift: true });
    expect(f.delivery.postcode).toBe("11000");
    // Its scope and the delivery notice it sold come with it (Owl Council 3, S1).
    expect(f.scope).toBe("FTL");
    expect(f.delivery.avizaceRequired).toBe(false);
    const ltl = formFromQuote("QCZ2", { ...data, road: { ...data.road!, scope: "LTL", extras: { ...data.road!.extras, avizace: true } } } as SalesQuoteData, [site], TODAY);
    expect(ltl.scope).toBe("LTL");
    expect(ltl.delivery.avizaceRequired).toBe(true);
  });
});

// A tariff price with no sell list to take it from is said while the form is filled (mock council S6-5).
describe("a missing Standard sell list", () => {
  const form = { priceSource: "TARIFF" as const, scope: "FTL" as const, customerId: "c1" };
  const standard = { side: "SELL" as const, scope: "FTL" as const, ownerCustomerId: null };

  it("is said for a tariff price when neither the Standard list of the scope nor the customer's own exists", () => {
    const note = "No Standard FTL sell tariff: add one under Tariffs or pick Agreed price.";
    expect(missingSellListNote(form, [])).toBe(note);
    // An LTL list, a buy tariff or another customer's list does not price an FTL order of c1.
    expect(missingSellListNote(form, [{ ...standard, scope: "LTL" }, { ...standard, side: "BUY", ownerCustomerId: "h1" }, { ...standard, ownerCustomerId: "c2" }])).toBe(note);
    expect(missingSellListNote({ ...form, scope: "LTL" }, [standard])).toBe("No Standard LTL sell tariff: add one under Tariffs or pick Agreed price.");
  });

  it("is not said when a list can price it, for another price source, or while the tariffs are not known", () => {
    expect(missingSellListNote(form, [standard])).toBeNull();
    expect(missingSellListNote(form, [{ ...standard, ownerCustomerId: "c1" }])).toBeNull();
    expect(missingSellListNote({ ...form, priceSource: "MANUAL" }, [])).toBeNull();
    expect(missingSellListNote({ ...form, priceSource: "QUOTE" }, [])).toBeNull();
    expect(missingSellListNote(form, null)).toBeNull();
  });
});

// A site's "Tail lift needed" ticks the load's tail lift (Owl Council 3, S6).
describe("the site's tail lift", () => {
  const lift = { ...site, id: "s2", tailLiftNeeded: true } as CustomerSiteItem;
  it("ticks it when a site that needs one is put on a stop, and never unticks it", () => {
    const f = emptyConsignmentForm("new", TODAY);
    const withLift = withStop(f, "delivery", stopFromSite(lift), [site, lift]);
    expect(withLift.load.tailLift).toBe(true);
    expect(withStop(f, "delivery", stopFromSite(site), [site, lift]).load.tailLift).toBe(false);
    expect(withStop(withLift, "delivery", stopFromSite(site), [site, lift]).load.tailLift).toBe(true);
  });

  it("does not tick it again when the stop is only typed in, so one taken off stays off (Test Council S12-05)", () => {
    const picked = withStop(emptyConsignmentForm("new", TODAY), "delivery", stopFromSite(lift), [site, lift]);
    // The consignee has a forklift that day: the dispatcher takes the tail lift off, then types a reference and a note.
    const off = { ...picked, load: { ...picked.load, tailLift: false } };
    const typed = withStop(off, "delivery", { ...off.delivery, reference: "CMR 123", notes: "Gate 4" }, [site, lift]);
    expect(typed.delivery).toMatchObject({ reference: "CMR 123", notes: "Gate 4", siteId: "s2" });
    expect(typed.load.tailLift).toBe(false);
    // After the pick-up the load is locked: a stored consignment without a tail lift keeps it off through the edit.
    expect(withStop(typed, "delivery", { ...typed.delivery, contactPhone: "+420 600 111 222" }, [site, lift]).load.tailLift).toBe(false);
    // Picking the site again, or another one that needs it, ticks it.
    const other = { ...lift, id: "s3" } as CustomerSiteItem;
    expect(withStop(typed, "delivery", stopFromSite(other), [site, lift, other]).load.tailLift).toBe(true);
    expect(withStop({ ...typed, delivery: { ...typed.delivery, siteId: null } }, "delivery", stopFromSite(lift), [site, lift]).load.tailLift).toBe(true);
  });

  it("from a job whose delivery site needs one", () => {
    const job = { id: "sh1", jobNumber: "CZ1", customerId: "cust", customer: "ACME", deliverySiteId: "s2", deliveryPostcode: "60200", consignee: "Shop", deliveryCountry: "CZ" };
    expect(formFromShipment(job as unknown as ShipmentItem, [lift], TODAY).load.tailLift).toBe(true);
  });
});

// A delivery to a private person is always announced: the form shows the notice the server books (Test Council S12-02).
describe("B2C and the delivery notice", () => {
  it("ticks the delivery's notice with B2C, and leaves it when B2C is taken off", () => {
    const f = emptyConsignmentForm("new", TODAY);
    expect(f.delivery.avizaceRequired).toBe(false);
    const b2c = withLoad(f, { ...f.load, b2c: true });
    expect(b2c.load.b2c).toBe(true);
    expect(b2c.delivery.avizaceRequired).toBe(true);
    expect(b2c.pickup.avizaceRequired).toBe(false);
    expect(withLoad(b2c, { ...b2c.load, b2c: false }).delivery.avizaceRequired).toBe(true);
    // Any other change of the load leaves the stops alone.
    expect(withLoad(f, { ...f.load, weightKg: 500 }).delivery).toBe(f.delivery);
  });

  it("a B2C quote comes with the notice shown", () => {
    const data = {
      customerId: "cust",
      road: { fromSiteId: null, fromPostcode: "602 00", toSiteId: null, toPostcode: "110 00", pickupDate: null, pickupTime: null, scope: "FTL", pieces: 1, palletPlaces: 1, ldm: 0, weightKg: 100, cbm: 0, extras: { adr: false, tailLift: false, avizace: false, timeWindow: false, b2c: true, nonStackable: false, waitingHours: 0, declaredValueCzk: null } },
      roadPricing: { serviceLevel: "D1" },
    } as unknown as SalesQuoteData;
    expect(formFromQuote("QCZ1", data, [], TODAY).delivery.avizaceRequired).toBe(true);
  });
});
