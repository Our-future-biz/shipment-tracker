import { businessDayOf, businessMoment, businessTime } from "@/lib/date";
import type { ConsignmentCreate, ConsignmentDetail, ConsignmentScope, ConsignmentUpdate, LastMile, LoadInput, StopInput } from "@/hooks/useTruckingConsignments";
import type { CustomerSiteItem } from "@/hooks/useCustomerSites";
import type { ShipmentItem } from "@/hooks/useShipments";
import type { SalesQuoteData } from "@/app/sales/_lib/types";
import { isValidPsc, pscDigits } from "./hauliers";
import type { ServiceLevelCode } from "./tariffs";
import type { TariffListItem } from "@/hooks/useTrucking";

// The Create / Edit consignment form: an order taken from a job, a quote or typed new, its checks
// and the request it sends. Pure (tested in consignmentForm.test.ts).

/** Where the order comes from: an existing job, a quote, or a new domestic order (a job is created). */
export type ConsignmentSource = "job" | "quote" | "new";

export const SOURCE_OPTIONS: { value: ConsignmentSource; label: string }[] = [
  { value: "job", label: "From job no." },
  { value: "quote", label: "From quote" },
  { value: "new", label: "New domestic order" },
];

export type PriceSource = "TARIFF" | "QUOTE" | "MANUAL";

/**
 * Express fixed date gives no date of its own: the delivery day agreed with the customer is asked
 * here and stored as the promised date (User Council Q13). A time agreed with it is the Delivery
 * stop's "by" time - the end of its time window - so the transport order prints "21.10.2026, by 14:00".
 */
export const FIXED_LEVEL: ServiceLevelCode = "EXP_FIXED";

export const SCOPE_OPTIONS: { value: ConsignmentScope; label: string }[] = [
  { value: "FTL", label: "FTL — direct, a whole truck" },
  { value: "LTL", label: "LTL — groupage through our warehouse" },
];

export const LAST_MILE_OPTIONS: { value: LastMile; label: string }[] = [
  { value: "OWN_RUN", label: "Own delivery run" },
  { value: "PARTNER", label: "Partner network" },
];

export interface ConsignmentForm {
  source: ConsignmentSource;
  scope: ConsignmentScope;
  /** LTL: the customer brings the goods to our warehouse (no pick-up run). */
  selfDelivered: boolean;
  lastMile: LastMile;
  partnerHaulierCustomerId: string | null;
  shipmentId: string | null;
  jobNumber: string;
  customerId: string | null;
  customerName: string | null;
  quoteNumber: string | null;
  serviceLevel: ServiceLevelCode | null;
  pickupDate: string;
  pickupTime: string | null;
  /** Express fixed date: the delivery day agreed with the customer (YYYY-MM-DD); null for the other levels. */
  fixedDeliveryDate: string | null;
  pickup: StopInput;
  delivery: StopInput;
  load: LoadInput;
  priceSource: PriceSource;
  manualTotal: number | null;
  manualCurrency: "CZK" | "EUR";
  manualReason: string;
}

export const emptyStop = (): StopInput => ({
  siteId: null,
  name: "",
  street: "",
  postcode: "",
  city: "",
  country: "CZ",
  windowFrom: null,
  windowTo: null,
  contactName: "",
  contactPhone: "",
  avizaceRequired: false,
  reference: "",
  notes: "",
});

export const emptyLoad = (): LoadInput => ({
  pieces: 1,
  palletPlaces: 0,
  ldm: 0,
  weightKg: 0,
  cbm: 0,
  adr: false,
  adrUn: "",
  adrClass: "",
  adrPackingGroup: "",
  adrShippingName: "",
  adrTunnelCode: "",
  adrQuantity: "",
  goodsValue: null,
  goodsValueCurrency: "CZK",
  nonStackable: false,
  tailLift: false,
  b2c: false,
  description: "",
});

export const emptyConsignmentForm = (source: ConsignmentSource, today: string): ConsignmentForm => ({
  source,
  scope: "FTL",
  selfDelivered: false,
  lastMile: "OWN_RUN",
  partnerHaulierCustomerId: null,
  shipmentId: null,
  jobNumber: "",
  customerId: null,
  customerName: null,
  quoteNumber: null,
  serviceLevel: "D1",
  pickupDate: today,
  pickupTime: null,
  fixedDeliveryDate: null,
  pickup: emptyStop(),
  delivery: emptyStop(),
  load: emptyLoad(),
  priceSource: "TARIFF",
  manualTotal: null,
  manualCurrency: "CZK",
  manualReason: "",
});

/** A stop filled from a customer's site: address, who to call before arriving, loading notes. */
export function stopFromSite(site: CustomerSiteItem, stop: StopInput = emptyStop()): StopInput {
  return {
    ...stop,
    siteId: site.id,
    name: site.label,
    street: site.street,
    postcode: site.country === "CZ" ? pscDigits(site.postcode) : site.postcode,
    city: site.city,
    country: site.country || "CZ",
    contactName: site.avizaceName,
    contactPhone: site.avizacePhone,
    avizaceRequired: !!site.avizaceName || !!site.avizacePhone || stop.avizaceRequired,
    notes: site.loadingNotes || stop.notes,
  };
}

/** A stop from a site the job or quote names, else from what it carries itself (postcode, address). */
function stopFrom(siteId: string | null | undefined, postcode: string | null | undefined, fallback: Partial<StopInput>, sites: readonly CustomerSiteItem[]): StopInput {
  const site = siteId ? sites.find((s) => s.id === siteId) : undefined;
  if (site) return stopFromSite(site);
  return { ...emptyStop(), ...fallback, postcode: pscDigits(postcode ?? "") };
}

/** The department of Trucking's own jobs (Shipments). */
const ROAD_DEPARTMENT = "Road Department";

/**
 * The job's department when it is another department's - a consignment on it is billed internally and priced from
 * the Internal tariff (Owl Council 3, D20) - else null. A job without a department is Trucking's own, as the server
 * counts it (lib/internalRules isInternalDepartment).
 */
export function internalDepartmentOf(department: string | null | undefined): string | null {
  const d = (department ?? "").trim();
  return d !== "" && d.toLowerCase() !== ROAD_DEPARTMENT.toLowerCase() ? d : null;
}

/**
 * The order of an existing job: its customer, pick-up and delivery (sites when the job names them). The
 * delivery's contact, telephone and notes also come from the job: the consignee's Contact, Delivery Phone and
 * Delivery Notes, which an approved Import Instructions form fills (User Council E5), so the dispatcher doesn't
 * retype them from its PDF. The person and the number are taken as one pair - the site's when it names
 * someone to call, else the job's - so nobody's name goes out beside someone else's phone. The job's notes
 * (its time window) are added to the site's own loading notes rather than hidden by them.
 */
export function formFromShipment(shipment: ShipmentItem, sites: readonly CustomerSiteItem[], today: string): ConsignmentForm {
  return withSitesTailLift(jobForm(shipment, sites, today), sites);
}

function jobForm(shipment: ShipmentItem, sites: readonly CustomerSiteItem[], today: string): ConsignmentForm {
  const form = emptyConsignmentForm("job", today);
  const delivery = stopFrom(shipment.deliverySiteId, shipment.deliveryPostcode, { name: shipment.consignee, street: shipment.deliveryAddress, country: shipment.deliveryCountry || "CZ" }, sites);
  const siteContact = !!(delivery.contactName || delivery.contactPhone);
  const jobNotes = (shipment.deliveryNotes ?? "").trim();
  return {
    ...form,
    shipmentId: shipment.id,
    jobNumber: shipment.jobNumber,
    customerId: shipment.customerId,
    customerName: shipment.customer || null,
    pickupDate: /^\d{4}-\d{2}-\d{2}$/.test(shipment.pickupDate ?? "") ? shipment.pickupDate! : today,
    pickup: stopFrom(shipment.pickupSiteId, shipment.pickupPostcode, { name: shipment.shipper, street: shipment.pickupAddress, country: shipment.pickupCountry || "CZ" }, sites),
    delivery: {
      ...delivery,
      contactName: siteContact ? delivery.contactName : shipment.consigneeContact || "",
      contactPhone: siteContact ? delivery.contactPhone : shipment.deliveryPhone || "",
      notes: [delivery.notes.trim(), delivery.notes.includes(jobNotes) ? "" : jobNotes].filter(Boolean).join("\n"),
    },
  };
}

/** The order of a quote's road transport: customer, sites or postcodes, date, what is carried and the level priced. */
export function formFromQuote(quoteNumber: string, data: SalesQuoteData, sites: readonly CustomerSiteItem[], today: string): ConsignmentForm {
  const form = withSitesTailLift(quoteForm(quoteNumber, data, sites, today), sites);
  // A B2C quote shows the delivery notice the server books with it (Test Council S12-02).
  return withLoad(form, form.load);
}

function quoteForm(quoteNumber: string, data: SalesQuoteData, sites: readonly CustomerSiteItem[], today: string): ConsignmentForm {
  const form = emptyConsignmentForm("quote", today);
  const road = data.road;
  const delivery = stopFrom(road?.toSiteId, road?.toPostcode, {}, sites);
  return {
    ...form,
    // The quote's scope and every extra it sold come with it (Owl Council 3, S1): an LTL quote books LTL.
    scope: road?.scope === "LTL" ? "LTL" : "FTL",
    customerId: data.customerId ?? null,
    customerName: data.customerName ?? null,
    quoteNumber,
    serviceLevel: data.roadPricing?.serviceLevel ?? form.serviceLevel,
    pickupDate: road?.pickupDate && road.pickupDate >= today ? road.pickupDate : today,
    pickupTime: road?.pickupTime ?? null,
    pickup: stopFrom(road?.fromSiteId, road?.fromPostcode, {}, sites),
    delivery: road?.extras.avizace ? { ...delivery, avizaceRequired: true } : delivery,
    load: road
      ? {
          ...form.load,
          pieces: road.pieces,
          palletPlaces: road.palletPlaces,
          ldm: road.ldm,
          weightKg: road.weightKg,
          cbm: road.cbm,
          adr: road.extras.adr,
          nonStackable: road.extras.nonStackable,
          tailLift: road.extras.tailLift,
          b2c: road.extras.b2c,
        }
      : form.load,
    // A quote priced from the tariff is booked at that price.
    priceSource: data.roadPricing ? "QUOTE" : "TARIFF",
  };
}

/** The form of a stored consignment, for Edit. */
export function formFromDetail(c: ConsignmentDetail): ConsignmentForm {
  const strip = ({ siteId, name, street, postcode, city, country, windowFrom, windowTo, contactName, contactPhone, avizaceRequired, reference, notes }: StopInput): StopInput => ({
    siteId,
    name,
    street,
    postcode,
    city,
    country,
    windowFrom,
    windowTo,
    contactName,
    contactPhone,
    avizaceRequired,
    reference,
    notes,
  });
  const sell = c.sell;
  return {
    source: "job",
    scope: c.scope,
    selfDelivered: c.selfDelivered,
    lastMile: c.lastMile,
    partnerHaulierCustomerId: c.partnerHaulierCustomerId,
    shipmentId: c.shipmentId,
    jobNumber: c.jobNumber,
    customerId: c.customerId,
    customerName: c.customerName,
    quoteNumber: c.quoteNumber,
    serviceLevel: c.serviceLevel,
    pickupDate: c.pickupDate,
    pickupTime: c.pickupTime ?? null,
    fixedDeliveryDate: c.serviceLevel === FIXED_LEVEL ? c.promisedDate : null,
    pickup: strip(c.pickup),
    delivery: strip(c.delivery),
    load: { ...c.load },
    priceSource: sell?.source ?? "TARIFF",
    manualTotal: sell?.source === "MANUAL" ? sell.total : null,
    manualCurrency: sell?.currency ?? "CZK",
    manualReason: sell?.overrideReason ?? "",
  };
}

/** The "by" time of the fixed delivery date: the end of the delivery window when it falls on that day. */
export function fixedDeliveryTime(f: Pick<ConsignmentForm, "fixedDeliveryDate" | "delivery">): string | null {
  const to = f.delivery.windowTo;
  if (!to || !f.fixedDeliveryDate) return null;
  return businessDayOf(to) === f.fixedDeliveryDate ? windowTime(to) : null;
}

/** The form with the fixed delivery date and its optional time: the time is the delivery window's end and moves with the day. */
export function withFixedDelivery(f: ConsignmentForm, date: string | null, time: string | null): ConsignmentForm {
  const ours = fixedDeliveryTime(f) !== null;
  let windowTo = f.delivery.windowTo;
  if (date && time) windowTo = atDay(date, time);
  else if (date && ours) windowTo = null;
  // The delivery's time window is on the fixed date: a start typed for another day moves with it.
  return { ...f, fixedDeliveryDate: date, delivery: withWindowDay({ ...f.delivery, windowTo }, date) };
}

// A stop's time window is a from–to time on the stop's day (user council T17: a date-range picker
// offered days, not hours, and dropped a clicked day until OK was pressed). The pick-up's day is the
// planned pick-up, an Express fixed date's delivery day is that date; any other delivery day is picked.
// The days and times are Prague's, wherever the browser sits: the server prints them in Prague time.

/** The day (YYYY-MM-DD, Prague) the stop's window is on, or null when it has none. */
export function windowDay(s: Pick<StopInput, "windowFrom" | "windowTo">): string | null {
  return businessDayOf(s.windowFrom ?? s.windowTo) || null;
}

/** "HH:mm" (Prague) of a window end, or null. */
export const windowTime = (at: string | null): string | null => businessTime(at) || null;

const atDay = (day: string, time: string | null) => (time ? businessMoment(day, time) : null);

/** The stop with its window set to these times on `day` (a missing time leaves that end open). */
export function withWindowTimes<S extends StopInput>(s: S, day: string, from: string | null, to: string | null): S {
  return { ...s, windowFrom: atDay(day, from), windowTo: atDay(day, to) };
}

/** The stop with its window moved to another day, the times kept (the pick-up date or fixed date changed). */
export function withWindowDay<S extends StopInput>(s: S, day: string | null): S {
  const on = windowDay(s);
  if (!day || !on || on === day) return s;
  return withWindowTimes(s, day, windowTime(s.windowFrom), windowTime(s.windowTo));
}

function fixedDateProblems(f: ConsignmentForm, missingAllowed: boolean): string[] {
  if (f.serviceLevel !== FIXED_LEVEL) return [];
  const day = f.fixedDeliveryDate;
  if (!day && missingAllowed) return [];
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return ["Express fixed date: the fixed delivery date agreed with the customer"];
  if (day < f.pickupDate) return ["The fixed delivery date cannot be before the pick-up"];
  const { windowFrom, windowTo } = f.delivery;
  const off = (windowFrom && businessDayOf(windowFrom) > day) || (windowTo && businessDayOf(windowTo) < day);
  return off ? ["Delivery: the time window is not on the fixed delivery date"] : [];
}

const isTime = (v: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const notNegative = (n: number) => Number.isFinite(n) && n >= 0;

function stopProblems(label: string, s: StopInput): string[] {
  const out: string[] = [];
  if (!s.name.trim()) out.push(`${label}: name of the company or site`);
  if (!s.city.trim()) out.push(`${label}: city`);
  if (s.country === "CZ" && !isValidPsc(s.postcode)) out.push(`${label}: postcode (PSČ) has 5 digits`);
  if (s.country !== "CZ" && !s.postcode.trim()) out.push(`${label}: postcode`);
  if (s.windowFrom && s.windowTo && s.windowFrom > s.windowTo) out.push(`${label}: the time window ends before it starts`);
  if (s.avizaceRequired && !s.contactPhone.trim()) out.push(`${label}: a phone for the delivery notice`);
  return out;
}

/**
 * Why the order cannot be saved yet, one line per problem. `limited`: picked up, only notes and
 * references change. `fixedDateMissingAllowed`: an Express fixed date consignment booked before the
 * agreed day was asked - its edit saves while the day is still missing, as the server takes it
 * (mock council R24); a day typed is checked.
 */
/** The tunnel restriction codes of ADR 8.6.4, as the server takes them (Test Council S10-16: B1000C and C5000D were refused). */
export const ADR_TUNNEL_CODES: readonly string[] = ["B", "B1000C", "B/D", "B/E", "C", "C5000D", "C/D", "C/E", "D", "D/E", "E", "-"];

export function consignmentFormProblems(f: ConsignmentForm, opts: { limited?: boolean; fixedDateMissingAllowed?: boolean; internal?: boolean } = {}): string[] {
  const out: string[] = [];
  if (f.source === "job" && !f.shipmentId) out.push("Pick the job");
  if (f.source === "quote" && !f.quoteNumber) out.push("Pick the quote");
  if (!f.customerId) out.push(f.source === "job" ? "The job has no customer from the Customer Database — set it in Shipments first" : "Pick the customer");
  // After the pick-up it stays as stored: one booked without it could save nothing at all.
  if (!f.serviceLevel && !opts.limited) out.push("Choose the service level");
  if (f.scope === "LTL" && f.lastMile === "PARTNER" && !f.partnerHaulierCustomerId) out.push("Pick the partner haulier of the last mile");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.pickupDate)) out.push("Pick-up date is required");
  if (f.pickupTime != null && !isTime(f.pickupTime)) out.push("Pick-up time must be HH:MM");
  // After the pick-up the date stays as stored (an older consignment may have none).
  if (!opts.limited) out.push(...fixedDateProblems(f, !!opts.fixedDateMissingAllowed));
  out.push(...stopProblems("Pick-up", f.pickup), ...stopProblems("Delivery", f.delivery));
  const l = f.load;
  if (![l.pieces, l.palletPlaces, l.ldm, l.weightKg, l.cbm].every(notNegative)) out.push("Quantities cannot be negative");
  if (l.weightKg <= 0) out.push("Weight (kg) is required");
  if (l.adr && !/^\d{4}$/.test(l.adrUn.trim())) out.push("ADR: the UN number has 4 digits");
  if (l.adr && !l.adrClass.trim()) out.push("ADR: the class");
  // What the ADR transport document says (Owl Council 3, C3); ADR goes FTL only (D28).
  // An ADR load booked before these three were asked is saved as it stands after the pick-up, when
  // only notes and references change (Test Council S10-11); typing one asks for all three.
  const adrDocument = [l.adrShippingName, l.adrTunnelCode, l.adrQuantity].map((x) => (x ?? "").trim());
  const adrAsked = l.adr && !(opts.limited && adrDocument.every((x) => !x));
  if (adrAsked && !adrDocument[0]) out.push("ADR: the proper shipping name");
  if (adrAsked && !ADR_TUNNEL_CODES.includes(adrDocument[1]!.toUpperCase().replace(/[()]/g, ""))) out.push("ADR: the tunnel code, like D/E or C5000D (- for none)");
  if (adrAsked && !adrDocument[2]) out.push("ADR: the quantity");
  if (l.adr && f.scope === "LTL") out.push("Dangerous goods (ADR) go FTL only");
  // Another department's job asks no sell price (its fields are hidden): the server prices it from the Internal tariff (D20).
  if (opts.internal) return out;
  if (f.priceSource === "QUOTE" && !f.quoteNumber) out.push("A price from the quote needs the quote");
  if (f.priceSource === "MANUAL") {
    if (f.manualTotal == null || !(f.manualTotal > 0)) out.push("Agreed price: the total");
    if (f.manualReason.trim().length < 3) out.push("Agreed price: why the tariff is not used");
  }
  return out;
}

/**
 * A Road consignment with no customer price: none, or the Internal tariff's kept from when its job was another
 * department's (never sold, Owl Council 3, D20). Its price may be given after the pick-up too, as the server takes it.
 */
export const customerPriceMissing = (c: Pick<ConsignmentDetail, "internal" | "sell">): boolean => !c.internal && (!c.sell || !!c.sell.internal);

/** An Express fixed date consignment stored without its agreed day (booked before it was asked; mock council R24). */
export const fixedDayMissing = (c: Pick<ConsignmentDetail, "serviceLevel" | "promisedDate">): boolean => c.serviceLevel === FIXED_LEVEL && !c.promisedDate;

/** What of a tariff the form needs to know whether one can price it. */
export type SellListFacts = Pick<TariffListItem, "side" | "scope" | "ownerCustomerId">;

/**
 * Said while the form is filled, not first on Create (User Council T2, mock council S6-5): a tariff
 * price with no sell list to take it from - neither the Standard list of the scope nor the
 * customer's own - is refused by the server ("No Standard FTL sell list"). Null while the tariffs
 * are not known (not read, or failed): nothing is guessed then.
 */
export function missingSellListNote(f: Pick<ConsignmentForm, "priceSource" | "scope" | "customerId">, tariffs: readonly SellListFacts[] | null): string | null {
  if (f.priceSource !== "TARIFF" || !tariffs) return null;
  const sell = tariffs.filter((t) => t.side === "SELL" && t.scope === f.scope);
  if (sell.some((t) => !t.ownerCustomerId || (!!f.customerId && t.ownerCustomerId === f.customerId))) return null;
  return `No Standard ${f.scope} sell tariff: add one under Tariffs or pick Agreed price.`;
}

/**
 * The price the request carries. Another department's job (`internal`) carries the plain tariff source whatever the
 * hidden fields hold: the server prices it from the Internal tariff, and a half-filled agreed price would be refused.
 */
function priceOf(f: ConsignmentForm, internal = false): ConsignmentCreate["price"] {
  if (internal) return { source: "TARIFF" };
  if (f.priceSource === "MANUAL") return { source: "MANUAL", total: f.manualTotal ?? 0, currency: f.manualCurrency, reason: f.manualReason.trim() };
  return { source: f.priceSource };
}

const trimStop = (s: StopInput): StopInput => ({ ...s, name: s.name.trim(), street: s.street.trim(), city: s.city.trim(), postcode: s.country === "CZ" ? pscDigits(s.postcode) : s.postcode.trim() });

/**
 * The create request; call only when consignmentFormProblems is empty. A new domestic order has no job yet. `internal`:
 * the job is another department's (no sell price is asked, priceOf).
 */
export function toCreateRequest(f: ConsignmentForm, internal = false): ConsignmentCreate {
  return {
    shipmentId: f.source === "new" ? null : f.shipmentId,
    customerId: f.customerId ?? "",
    quoteNumber: f.quoteNumber,
    // None only on one picked up without it: a level put in its place would be refused there.
    serviceLevel: f.serviceLevel,
    pickupDate: f.pickupDate,
    pickupTime: f.pickupTime,
    pickup: trimStop(f.pickup),
    delivery: trimStop(f.delivery),
    load: f.load,
    price: priceOf(f, internal),
    fixedDeliveryDate: f.serviceLevel === FIXED_LEVEL ? f.fixedDeliveryDate : null,
    ...ltlFields(f),
  };
}

/** The LTL choices; an FTL consignment sends the plain defaults. */
function ltlFields(f: ConsignmentForm): Pick<ConsignmentCreate, "scope" | "selfDelivered" | "lastMile" | "partnerHaulierCustomerId"> {
  if (f.scope !== "LTL") return { scope: "FTL", selfDelivered: false, lastMile: "OWN_RUN", partnerHaulierCustomerId: null };
  return { scope: "LTL", selfDelivered: f.selfDelivered, lastMile: f.lastMile, partnerHaulierCustomerId: f.lastMile === "PARTNER" ? f.partnerHaulierCustomerId : null };
}

/**
 * The update request with the version read; `reprice` prices again from the tariff or quote. An
 * agreed price is sent as it reads and the server takes it when it changed (mock test run F2): there
 * is nothing to price it again from, so `reprice` is never sent with it.
 */
export function toUpdateRequest(f: ConsignmentForm, version: number, reprice: boolean, internal = false): ConsignmentUpdate {
  const c = toCreateRequest(f, internal);
  return {
    quoteNumber: c.quoteNumber,
    serviceLevel: c.serviceLevel,
    pickupDate: c.pickupDate,
    pickupTime: c.pickupTime,
    pickup: c.pickup,
    delivery: c.delivery,
    load: c.load,
    price: c.price,
    version,
    reprice: reprice && (internal || f.priceSource !== "MANUAL"),
    scope: c.scope,
    selfDelivered: c.selfDelivered,
    lastMile: c.lastMile,
    partnerHaulierCustomerId: c.partnerHaulierCustomerId,
    fixedDeliveryDate: c.fixedDeliveryDate,
  };
}

/** Whether a stop's site asks for a tail lift (Owl Council 3, S6: the site's "Tail lift needed"). */
const siteNeedsTailLift = (stop: StopInput, sites: readonly CustomerSiteItem[]) => !!stop.siteId && !!sites.find((s) => s.id === stop.siteId)?.tailLiftNeeded;

/**
 * The form with a stop set: picking a site that needs a tail lift ticks the load's tail lift (never unticks it - the
 * user may still take it off), so the tail-lift surcharge and the haulier's truck follow the site.
 *
 * Only when the stop's site itself changes (Test Council S12-05): this runs on every keystroke in a stop, and it
 * used to tick the tail lift again whenever it was off - a tail lift the dispatcher took off came back with the
 * next letter typed, and after the pick-up, where the load is locked, the save of a reference or a note was then
 * refused ("only notes and references can change"). The site picker is off after the pick-up, so nothing is
 * ticked there.
 */
export function withStop(form: ConsignmentForm, which: "pickup" | "delivery", stop: StopInput, sites: readonly CustomerSiteItem[]): ConsignmentForm {
  const next = { ...form, [which]: stop };
  const sitePicked = stop.siteId !== form[which].siteId;
  return sitePicked && siteNeedsTailLift(stop, sites) && !form.load.tailLift ? { ...next, load: { ...next.load, tailLift: true } } : next;
}

/**
 * The form with its load set: a delivery to a private person is always announced, so ticking B2C ticks the
 * delivery's notice - the server books it so (consignmentRules cleanFields), and the form showed it unticked
 * (Test Council S12-02). Unticking B2C leaves the notice as it is.
 */
export function withLoad(form: ConsignmentForm, load: LoadInput): ConsignmentForm {
  const next = { ...form, load };
  return load.b2c && !form.delivery.avizaceRequired ? { ...next, delivery: { ...form.delivery, avizaceRequired: true } } : next;
}

/** A form filled from a job or a quote, its sites' tail lift ticked. */
export const withSitesTailLift = (form: ConsignmentForm, sites: readonly CustomerSiteItem[]): ConsignmentForm =>
  siteNeedsTailLift(form.pickup, sites) || siteNeedsTailLift(form.delivery, sites) ? { ...form, load: { ...form.load, tailLift: true } } : form;
