import { describe, expect, it } from "vitest";
import { bookingExtras, carriedApproval, quoteBookingRefusal, quoteCoverKey, quoteLaneRefusal, quoteSellLines, sameChargeAsQuoted, type QuoteBooking } from "../lib/quoteRules";

// A booking priced from a quote matches the quote (Owl Council 3, S1 · S10, D21).

const quote = (road: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({
  quoteNumber: "Q1",
  data: {
    roadPricing: { serviceLevel: "D1", serviceLabel: "+1 working day" },
    road: { palletPlaces: 4, ldm: 2, weightKg: 1500, cbm: 6, extras: { adr: false, tailLift: false, avizace: true, timeWindow: false, b2c: false, nonStackable: false }, ...road },
    ...extra,
  },
});
const booking = (over: Partial<QuoteBooking["load"]> = {}, stops: Partial<QuoteBooking["delivery"]> = {}): QuoteBooking => ({
  serviceLevel: null,
  load: { palletPlaces: 4, ldm: 2, weightKg: 1500, cbm: 6, adr: false, tailLift: false, b2c: false, nonStackable: false, ...over },
  // The pick-up site has a contact to call, as a customer's own warehouse usually does: it never had one here, which hid S12-02.
  pickup: { avizaceRequired: true, windowFrom: null, windowTo: null },
  delivery: { avizaceRequired: true, windowFrom: null, windowTo: null, ...stops },
});

describe("what a quote's price covers", () => {
  it("its level, a load up to its own, its extras", () => {
    expect(quoteBookingRefusal(quote(), booking())).toBeNull();
    expect(quoteBookingRefusal(quote(), { ...booking(), serviceLevel: "D1" })).toBeNull();
    expect(quoteBookingRefusal(quote(), { ...booking(), serviceLevel: "D2" })).toBe("Quote Q1 is priced for +1 working day: book it at that level, or price it from the tariff, or quote it again");
    expect(quoteBookingRefusal(quote(), booking({ ldm: 2.4, weightKg: 1600 }))).toBe(
      "The load is more than Quote Q1 was priced for: loading metres 2.4 m (quoted 2 m), weight 1600 kg (quoted 1500 kg) - price it from the tariff, or quote it again",
    );
    expect(quoteBookingRefusal(quote(), booking({}, { windowFrom: "2026-11-30T08:00" }))).toBe("Quote Q1 does not include a time window: price it from the tariff, or quote it again");
    // An extra the quote sold and the booking leaves out is no reason to refuse.
    expect(quoteBookingRefusal(quote(), booking({}, { avizaceRequired: false }))).toBeNull();
    expect(bookingExtras(booking({ tailLift: true }))).toMatchObject({ tailLift: true, avizace: true, timeWindow: false });
  });

  it("counts the delivery notice as the price does: the delivery stop's only (Test Council S12-02)", () => {
    const noNotice = quote({ extras: { adr: false, tailLift: false, avizace: false, timeWindow: false, b2c: false, nonStackable: false } });
    // A pick-up site with a contact to call: no surcharge, so nothing the quote had to sell.
    const pickupContact: QuoteBooking = { ...booking({}, { avizaceRequired: false }), pickup: { avizaceRequired: true, windowFrom: null, windowTo: null } };
    expect(bookingExtras(pickupContact).avizace).toBe(false);
    expect(quoteBookingRefusal(noNotice, pickupContact)).toBeNull();
    // The consignee's notice is charged: still refused when the quote did not sell it.
    expect(quoteBookingRefusal(noNotice, booking())).toBe("Quote Q1 does not include a delivery notice: price it from the tariff, or quote it again");
  });

  it("does not refuse a B2C quote for the notice every B2C booking gets (Test Council S12-02)", () => {
    const b2cQuote = quote({ extras: { adr: false, tailLift: false, avizace: false, timeWindow: false, b2c: true, nonStackable: false } });
    // The server ticks the notice with B2C (cleanFields); the quote sold B2C without it.
    expect(quoteBookingRefusal(b2cQuote, booking({ b2c: true }, { avizaceRequired: true }))).toBeNull();
    // A quote that did not sell B2C is refused for both.
    const plain = quote({ extras: { adr: false, tailLift: false, avizace: false, timeWindow: false, b2c: false, nonStackable: false } });
    expect(quoteBookingRefusal(plain, booking({ b2c: true }, { avizaceRequired: true }))).toBe(
      "Quote Q1 does not include a delivery notice, a delivery to a private person: price it from the tariff, or quote it again",
    );
  });

  it("takes a measure the quote left at 0 as not given when the load costs the same on its price list (Test Council S12-10)", () => {
    const band = (id: string, basis: string) => ({ id, basis, fromExcl: 0, toIncl: null });
    const list = (basis: string, surcharges: unknown[] = []) =>
      ({
        rates: [{ serviceLevel: "D1", zoneCode: "1", bandId: "b", amount: 9000, priceType: "FLAT" }],
        bands: [band("b", basis)],
        factors: { kgPerLdm: 1750, kgPerCbm: 333, kgPerPalletPlace: 700 },
        rounding: { moneyStep: 1, weightStepKg: 1 },
        surcharges,
      }) as never;
    // A full truck priced per trip, loading metres left at 0 on the quote: the real 13.6 m is no bigger load.
    const ftl = quote({ palletPlaces: 0, ldm: 0, weightKg: 22000, cbm: 0 });
    const real = booking({ palletPlaces: 33, ldm: 13.6, weightKg: 22000, cbm: 80 });
    expect(quoteBookingRefusal(ftl, real, list("TRIP"))).toBeNull();
    // Without the price list, or on a list priced by chargeable weight, the bigger figure is a bigger load.
    expect(quoteBookingRefusal(ftl, real)).toContain("loading metres 13.6 m (quoted 0 m)");
    expect(quoteBookingRefusal(ftl, real, list("KG"))).toContain("loading metres 13.6 m (quoted 0 m)");
    // By weight: metres that stay under the quoted weight cost the same.
    expect(quoteBookingRefusal(ftl, booking({ palletPlaces: 0, ldm: 2, weightKg: 22000, cbm: 0 }), list("KG"))).toBeNull();
    // A per-pallet surcharge counts the pallets: 33 where 0 were quoted is more.
    expect(quoteBookingRefusal(ftl, real, list("TRIP", [{ code: "TAIL_LIFT", calc: "PER_PALLET", value: 50, min: null, onBasePlusSurcharges: false }]))).toContain("pallet places 33 (quoted 0)");
    // A figure the quote did give still caps, whatever the list.
    expect(quoteBookingRefusal(ftl, { ...real, load: { ...real.load, weightKg: 23000 } }, list("TRIP"))).toContain("weight 23000 kg (quoted 22000 kg)");
    // Another level than the list has prices for: not judged, so the cap holds.
    expect(sameChargeAsQuoted(list("TRIP"), "D3", { palletPlaces: 0, ldm: 0, weightKg: 1, cbm: 0 }, { palletPlaces: 0, ldm: 1, weightKg: 1, cbm: 0 })).toBe(false);
  });

  it("words an edit's refusal for the stored price, and knows what an edit changes (Test Council S12-03)", () => {
    expect(quoteBookingRefusal(quote(), { ...booking(), serviceLevel: "EXP_1200" }, null, "edit")).toBe(
      'Quote Q1 is priced for +1 working day: keep that level, or switch the sell price to "From the tariff" and tick "Price again", or give an agreed price',
    );
    expect(quoteBookingRefusal(quote(), booking({ palletPlaces: 18 }), null, "edit")).toBe(
      'The load is more than Quote Q1 was priced for: pallet places 18 (quoted 4) - switch the sell price to "From the tariff" and tick "Price again", or give an agreed price',
    );
    const lane = { fromPostcode: "110 00", toPostcode: "60200" };
    const key = quoteCoverKey(booking(), lane);
    // The same lane typed another way, a pick-up contact: nothing the quote's price depends on.
    expect(quoteCoverKey({ ...booking(), pickup: { avizaceRequired: true, windowFrom: null, windowTo: null } }, { fromPostcode: "11000", toPostcode: "602 00" })).toBe(key);
    expect(quoteCoverKey(booking({ weightKg: 1400 }), lane)).not.toBe(key);
    expect(quoteCoverKey(booking({ tailLift: true }), lane)).not.toBe(key);
    expect(quoteCoverKey({ ...booking(), serviceLevel: "D2" }, lane)).not.toBe(key);
    expect(quoteCoverKey(booking(), { ...lane, toPostcode: "301 00" })).not.toBe(key);
    expect(quoteLaneRefusal({ quoteNumber: "Q1", data: { road: { fromPostcode: "110 00", toPostcode: "602 00", scope: "FTL" } } }, { ...lane, scope: "FTL" })).toBeNull();
    expect(quoteLaneRefusal({ quoteNumber: "Q1", data: { road: { fromPostcode: "110 00", toPostcode: "602 00", scope: "FTL" } } }, { ...lane, toPostcode: "30100", scope: "FTL" })).toContain("Quote Q1 is for 110 00 → 602 00");
  });

  it("carries a manager's approval of the quote's margin when the booking's is the same or better", () => {
    const approved = quote({}, { marginApproval: { byUserId: "u", byName: "boss", at: "2026-10-10T10:00:00Z", reason: "Strategic", marginCzk: 500 } });
    expect(carriedApproval(approved, 500, ["booker"])).toEqual({ byUserId: "u", byName: "boss", at: "2026-10-10T10:00:00Z", reason: "Approved on quote Q1: Strategic", marginCzk: 500 });
    expect(carriedApproval(approved, 499, ["booker"])).toBeNull();
    // The quote's margin went through its EUR and back: 100.02 CZK approved is the booking's whole 100 CZK (group recheck TC-0275).
    const roundTrip = quote({}, { marginApproval: { byUserId: "u", byName: "boss", at: "2026-10-10T10:00:00Z", reason: "Strategic", marginCzk: 100.02 } });
    expect(carriedApproval(roundTrip, 100, ["booker"])?.marginCzk).toBe(100);
    expect(carriedApproval(roundTrip, 99.5, ["booker"])).toBeNull();
    expect(carriedApproval(quote(), 900, ["booker"])).toBeNull();
    expect(carriedApproval(approved, null, ["booker"])).toBeNull();
  });

  it("does not carry the approval of who booked or planned the trip, nor one that names nobody (Test Council S8-03)", () => {
    const by = (byUserId: unknown) => quote({}, { marginApproval: { byUserId, byName: "boss", at: "2026-10-10T10:00:00Z", reason: "Strategic", marginCzk: 500 } });
    // The approver booked it himself
    expect(carriedApproval(by("u"), 500, ["u"])).toBeNull();
    // The approver planned the live trip
    expect(carriedApproval(by("u"), 500, ["booker", "u"])).toBeNull();
    // No trip yet, or people not known: another manager's approval carries
    expect(carriedApproval(by("u"), 500, ["booker", undefined])?.byUserId).toBe("u");
    expect(carriedApproval(by("u"), 500, [null, null])?.byUserId).toBe("u");
    // Nobody can tell whose it is
    expect(carriedApproval(by(""), 500, ["booker"])).toBeNull();
    expect(carriedApproval(by(undefined), 500, [null])).toBeNull();
  });
});

// Test Council S10-13: a road quote priced before 27 Nov with a declared value still has an Insurance line.
describe("a quote's Insurance line is not sold", () => {
  const line = (description: string, amount: number, over: Record<string, unknown> = {}) => ({ tariffRef: "trucking:v-sell:D1", chargeCode: "road_freight", description, amount, qty: 1, unit: "shipment", unitPrice: amount, currency: "CZK", ...over });

  it("leaves it out of what the booking sells: D25 switched it off, and no policy stands behind it", () => {
    const q = { quoteNumber: "Q1", data: { currency: "CZK", sellingLines: [line("Freight D1, zone 3", 9000), line("Fuel surcharge 12 %", 1080, { chargeCode: "road_fuel" }), line("Insurance", 450), line("Insurance — minimum", 300)] } };
    const sold = quoteSellLines(q);
    expect(sold).toMatchObject({ ok: true, total: 10080 });
    expect(sold.ok && sold.lines.map((l) => l.label)).toEqual(["Freight D1, zone 3", "Fuel surcharge 12 %"]);
    // A line a person typed by hand (no trucking tariff behind it) was never the engine's: untouched, as before.
    expect(quoteSellLines({ quoteNumber: "Q2", data: { currency: "CZK", sellingLines: [line("Insurance", 450)] } })).toMatchObject({ ok: false });
  });
});
