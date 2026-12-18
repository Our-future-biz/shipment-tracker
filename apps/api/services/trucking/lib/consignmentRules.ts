import { APIError } from "encore.dev/api";
import { businessDay, businessInstant, businessMinutes, businessTime, isRealYmd } from "../../../lib/businessDate";
import { czechPhoneProblem } from "../../../lib/phone";
import { chaseNotConfirmed, clockText, isLate, isWorkingDay, noShowFrom, pickupWhen, weekdayDate, type RoadDay } from "../../../lib/roadWork";
import type { ScreeningRead } from "./haulierScreening";
import { addWorkingDays, nextWorkingDay } from "../../../lib/workingDays";
import { isUuid } from "../../../lib/uuid";
import { normaliseCzPostcode } from "./haulierRules";
import { SERVICE_LEVEL_CODES } from "./settingsRules";
import { roundToStep } from "./rateEngine";
import { QUOTE_PRICE_NOTE } from "./fuelAtBooking";
import type {
  ConsignmentFields,
  ConsignmentNotice,
  ConsignmentPriceInput,
  ConsignmentScope,
  ConsignmentStatus,
  LoadInput,
  PodCheckInput,
  PodCondition,
  PodRemarkKind,
  PriceSnapshot,
  StampKind,
  StopInput,
  PromiseCause,
  PromiseChange,
  TripCancelCause,
  TripPriceInput,
  TripStatus,
} from "../interfaces/interfaces";

// Consignment and trip rules: what a consignment must look like to be saved, the status its
// stamps and trip give it, which stamp may follow which, the margin against the floor and what
// needs attention. Pure: no database, no Encore runtime besides the error type.

const bad = (message: string) => APIError.invalidArgument(message);

export const MAX_REASON = 500;
const MAX_TEXT = 300;
const MAX_NOTES = 2000;
/** A stamp may be dated back at most this many days. */
export const STAMP_BACKDATE_DAYS = 7;
/** Clock skew allowed for a stamp time sent by a browser. */
const FUTURE_SKEW_MS = 5 * 60_000;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export const STAMP_KINDS: readonly StampKind[] = ["confirmed", "pickedUp", "delivered", "podReceived"];

export const STAMP_LABEL: Record<StampKind, string> = {
  confirmed: "Confirmed by the haulier",
  pickedUp: "Picked up",
  delivered: "Delivered",
  podReceived: "POD received",
};

/** Statuses from which nothing about the goods has happened yet: the consignment may still be cancelled or fully edited. */
export const BEFORE_PICKUP: readonly ConsignmentStatus[] = ["BOOKED", "PLANNED", "ORDERED", "CONFIRMED"];

// ---- text helpers --------------------------------------------------------------------------------

const text = (v: unknown, what: string, max = MAX_TEXT): string => {
  if (v !== undefined && v !== null && typeof v !== "string") throw bad(`${what} must be text`);
  const s = typeof v === "string" ? v.trim() : "";
  if (s.length > max) throw bad(`${what} can be at most ${max} characters long`);
  return s;
};

const required = (v: unknown, what: string, max = MAX_TEXT): string => {
  const s = text(v, what, max);
  if (!s) throw bad(`${what} is required`);
  return s;
};

const number = (v: unknown, what: string): number => {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) throw bad(`${what} must be a number, 0 or more`);
  return v;
};

/** A reason given with a cancel, approval or void: 3 to 500 characters. */
export function cleanReason(v: unknown, what = "a reason"): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (s.length < 3 || s.length > MAX_REASON) throw bad(`Give ${what} (3 to ${MAX_REASON} characters)`);
  return s;
}

// ---- dispatchers and managers (Owl Council 3, M2 · R6, D7) ---------------------------------------

export const TRIP_CANCEL_CAUSES: readonly TripCancelCause[] = ["HAULIER", "CUSTOMER", "OURS", "OTHER"];

export const TRIP_CANCEL_CAUSE_LABEL: Record<TripCancelCause, string> = {
  HAULIER: "the haulier let us down",
  CUSTOMER: "the customer changed or called it off",
  OURS: "our change",
  OTHER: "another reason",
};

/** The notice's key on the booking: one per trip, taken off when a manager records the trip's charges. */
export const cancelChargesNoticeKey = (tripId: string) => `cancel-charges:${tripId}`;

/**
 * A trip the haulier had confirmed was cancelled (Test Council S8-Q3): a dispatcher may cancel on the
 * pick-up morning, when the haulier will invoice a cancellation fee and the customer may owe one, and
 * recording those is a manager's step nobody was asked to take. Not when the haulier let us down:
 * it has nothing to charge.
 */
export const cancelChargesNotice = (trip: { id: string; ref: string; haulierName: string }, at: Date): ConsignmentNotice => ({
  key: cancelChargesNoticeKey(trip.id),
  code: "CANCELLED_AFTER_CONFIRM",
  text: `Trip ${trip.ref} was cancelled after ${trip.haulierName} confirmed it: a manager records the cancellation charges on the trip (Charges…), or clears this when there are none`,
  at: at.toISOString(),
});

/** Why a trip is cancelled or its haulier swapped: one of TRIP_CANCEL_CAUSES, always asked. */
export function cleanCancelCause(v: unknown): TripCancelCause {
  if (typeof v === "string" && (TRIP_CANCEL_CAUSES as readonly string[]).includes(v)) return v as TripCancelCause;
  throw bad("Say why: the haulier let us down, the customer changed it, our change, or another reason");
}

/**
 * Any user voids the haulier's confirmation (before the pick-up: a later stamp must be voided
 * first); the stamps after it - picked up, delivered, POD - change the job's costs and Billing and
 * stay with a manager.
 */
export function voidNeedsManager(kind: StampKind): boolean {
  return kind !== "confirmed";
}

export const OWN_MARGIN =
  "You booked this consignment, planned its trip or last changed its price: another manager approves its margin below the floor (nobody approves their own margin)";

/**
 * Who last set the prices the margin is made of, from the history, newest first (Test Council S8-Q1):
 * a manager who neither booked nor planned could lower the agreed sell price in Edit and then approve
 * the below-floor margin that change caused. The last change of the sell price, and the last
 * re-pricing of the live trip, count as "their own margin" too.
 */
export function lastPricedBy(
  events: readonly { kind: string; tripId: string | null; byUserId: string | null; payload: { changes?: Record<string, unknown> } }[],
  liveTripId: string | null,
): string[] {
  const sell = events.find((e) => e.kind === "consignment_updated" && !!e.payload.changes && "sell" in e.payload.changes);
  const buy = liveTripId ? events.find((e) => e.kind === "trip_repriced" && e.tripId === liveTripId) : undefined;
  return [sell?.byUserId, buy?.byUserId].filter((x): x is string => !!x);
}

/** True when the user booked the consignment or planned its trip: their own margin, approved by another manager. */
export function ownMargin(userId: string | null | undefined, c: { createdByUserId: string | null }, trip: { createdByUserId: string | null } | null): boolean {
  if (!userId) return false;
  return c.createdByUserId === userId || trip?.createdByUserId === userId;
}

/** The hauliers taken off a booking (a trip of it cancelled or swapped), from its history, as the consignment page lists them. */
export const takenOffHauliers = (events: readonly { kind: string; customerId: string | null }[]): Set<string> =>
  new Set(events.filter((e) => e.kind === "trip_cancelled" && !!e.customerId).map((e) => e.customerId!));

/**
 * The haulier Plan trip suggests: the engine's first candidate that was never taken off this booking, as the
 * dialog suggests it (its firstOffered); null when every one was, or none is priced. A pick of another is logged.
 */
export const suggestedCandidate = <T extends { ownerCustomerId: string | null }>(candidates: readonly T[], takenOff: ReadonlySet<string>): T | null =>
  candidates.find((x) => !!x.ownerCustomerId && !takenOff.has(x.ownerCustomerId)) ?? null;

const isoOrNull = (v: unknown, what: string): string | null => {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v !== "string" || Number.isNaN(Date.parse(v))) throw bad(`${what} must be a date and time`);
  return new Date(v).toISOString();
};

// ---- stops and load ------------------------------------------------------------------------------

/** A stop as stored: texts trimmed, the country in capitals, a CZ postcode as its 5 digits. */
export function cleanStop(s: StopInput, label: string): StopInput {
  if (!s || typeof s !== "object") throw bad(`The ${label} is required`);
  const country = required(s.country, `The ${label} country`, 2).toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) throw bad(`The ${label} country must be a two-letter code (e.g. CZ)`);
  const typedPostcode = required(s.postcode, `The ${label} postcode`, 20);
  let postcode = typedPostcode.toUpperCase().replace(/\s+/g, " ");
  if (country === "CZ") {
    const cz = normaliseCzPostcode(typedPostcode);
    if (!cz) throw bad(`The ${label} postcode must be a CZ postcode, 5 digits like 110 00`);
    postcode = cz;
  }
  const siteId = s.siteId ? String(s.siteId) : null;
  if (siteId !== null && !isUuid(siteId)) throw bad(`The ${label} site is not a valid id`);
  const windowFrom = isoOrNull(s.windowFrom, `The ${label} window start`);
  const windowTo = isoOrNull(s.windowTo, `The ${label} window end`);
  if (windowFrom && windowTo && windowFrom > windowTo) throw bad(`The ${label} window ends before it starts`);
  return {
    siteId,
    name: required(s.name, `The ${label} name`),
    street: text(s.street, `The ${label} street`),
    postcode,
    city: required(s.city, `The ${label} city`),
    country,
    windowFrom,
    windowTo,
    contactName: text(s.contactName, `The ${label} contact name`),
    contactPhone: text(s.contactPhone, `The ${label} contact phone`, 50),
    avizaceRequired: s.avizaceRequired === true,
    reference: text(s.reference, `The ${label} reference`, 100),
    notes: text(s.notes, `The ${label} notes`, MAX_NOTES),
  };
}

const PACKING_GROUPS = ["", "I", "II", "III"] as const;

/**
 * The tunnel restriction codes of ADR 8.6.4 (Test Council S10-16: the old pattern refused B1000C and
 * C5000D, the codes of class 1 explosives such as some fireworks); "-" for none.
 */
export const ADR_TUNNEL_CODES: readonly string[] = ["B", "B1000C", "B/D", "B/E", "C", "C5000D", "C/D", "C/E", "D", "D/E", "E", "-"];

/** The ADR classes (ADR 2.2), class 2 and class 1 with their divisions; class 1 may carry its compatibility group ("1.4S"). */
export const ADR_CLASSES: readonly string[] = ["1", "1.1", "1.2", "1.3", "1.4", "1.5", "1.6", "2", "2.1", "2.2", "2.3", "3", "4.1", "4.2", "4.3", "5.1", "5.2", "6.1", "6.2", "7", "8", "9"];
/** A class of the ADR; class 1 divisions may carry their compatibility group (ADR 2.2.1.1.6: A-H, J, K, L, N, S). */
const isMainAdrClass = (v: string) => ADR_CLASSES.includes(v) || /^1\.[1-6][A-HJKLNS]$/.test(v);
/** A class, written with its subsidiary risks in brackets as the transport document gives them: "3 (6.1)", "8 (3, 6.1)". */
const SUBSIDIARY = /^(\S+?)\s*\(([^()]+)\)$/;
const isAdrClass = (v: string) => {
  const m = SUBSIDIARY.exec(v);
  if (!m) return isMainAdrClass(v);
  const subsidiaries = m[2].split(",").map((x) => x.trim());
  return isMainAdrClass(m[1]) && subsidiaries.every((x) => ADR_CLASSES.includes(x));
};
/** The class as compared with the one stored: case and spaces aside. */
const sameAdrClass = (a: string, b: string) => a.replace(/\s+/g, "").toUpperCase() === b.replace(/\s+/g, "").toUpperCase();

/**
 * The load as stored; ADR needs a UN number (4 digits) and a class of the ADR. `olderAdrAsStored`: an ADR load
 * booked before the shipping name, tunnel code and quantity were asked (27 Nov) whose order is out
 * already is saved as it stands - else not even a note could be saved on it after the pick-up, and
 * its job's moved pick-up date never arrived (Test Council S10-11). Before the order goes out, and
 * when any of the three is typed, all three are asked as ever.
 */
export function cleanLoad(l: LoadInput, olderAdrAsStored = false, storedAdrClass: string | null = null): LoadInput {
  if (!l || typeof l !== "object") throw bad("The load is required");
  const adr = l.adr === true;
  const adrUn = adr ? text(l.adrUn, "The UN number", 10).replace(/^UN\s*/i, "") : "";
  const adrClass = adr ? text(l.adrClass, "The ADR class", 20).toUpperCase() : "";
  const adrPackingGroup = adr ? (text(l.adrPackingGroup, "The packing group", 3).toUpperCase() as LoadInput["adrPackingGroup"]) : "";
  if (adr && !/^\d{4}$/.test(adrUn)) throw bad("ADR goods need the UN number, 4 digits like 1203");
  if (adr && !adrClass) throw bad("ADR goods need the ADR class");
  // Checked on a new class only: a consignment booked before the list was checked keeps the class it has,
  // so it can still be edited (a note after the pick-up, as olderAdrAsStored).
  const keptClass = storedAdrClass !== null && sameAdrClass(adrClass, storedAdrClass);
  if (adr && !keptClass && !isAdrClass(adrClass)) {
    throw bad("The ADR class must be one of 1 (or 1.1 to 1.6, with a compatibility group like 1.4S), 2, 3, 4.1, 4.2, 4.3, 5.1, 5.2, 6.1, 6.2, 7, 8 or 9, subsidiary risks in brackets like 3 (6.1)");
  }
  if (!PACKING_GROUPS.includes(adrPackingGroup)) throw bad("The packing group must be I, II or III");
  // What the ADR transport document says (ADR 5.4.1, Owl Council 3, C3).
  const adrShippingName = adr ? text(l.adrShippingName, "The proper shipping name", 200) : "";
  const adrTunnelCode = adr ? text(l.adrTunnelCode, "The tunnel restriction code", 10).toUpperCase().replace(/[()]/g, "") : "";
  const adrQuantity = adr ? text(l.adrQuantity, "The quantity of dangerous goods", 100) : "";
  const adrDocumentAsked = adr && !(olderAdrAsStored && !adrShippingName && !adrTunnelCode && !adrQuantity);
  if (adrDocumentAsked && !adrShippingName) throw bad("ADR goods need the proper shipping name, as the ADR transport document gives it");
  if (adrDocumentAsked && !ADR_TUNNEL_CODES.includes(adrTunnelCode)) throw bad("ADR goods need the tunnel restriction code, like D/E or C5000D (or - for none)");
  if (adrDocumentAsked && !adrQuantity) throw bad("ADR goods need the quantity, like 4 drums, 800 l");
  // What the goods are worth, compared with the haulier's cargo cover (Owl Council 3, D25).
  const goodsValue = l.goodsValue === null || l.goodsValue === undefined || (l.goodsValue as unknown) === "" ? null : number(l.goodsValue, "The goods value");
  const goodsValueCurrency = l.goodsValueCurrency === "EUR" ? "EUR" : "CZK";
  if (goodsValue !== null && goodsValue >= 1e11) throw bad("The goods value is too large");
  const load: LoadInput = {
    pieces: number(l.pieces ?? 0, "Colli"),
    palletPlaces: number(l.palletPlaces ?? 0, "Pallet places"),
    ldm: number(l.ldm ?? 0, "Loading metres"),
    weightKg: number(l.weightKg ?? 0, "The weight"),
    cbm: number(l.cbm ?? 0, "Cubic metres"),
    adr,
    adrUn,
    adrClass,
    adrPackingGroup,
    adrShippingName,
    adrTunnelCode,
    adrQuantity,
    goodsValue,
    goodsValueCurrency,
    nonStackable: l.nonStackable === true,
    tailLift: l.tailLift === true,
    b2c: l.b2c === true,
    description: text(l.description, "The goods description", 500),
  };
  if (load.weightKg + load.ldm + load.cbm + load.palletPlaces <= 0) throw bad("Give the weight, loading metres, cubic metres or pallet places");
  return load;
}

/** The price a create or an update asks for; a manual price needs a total above 0, CZK or EUR, and why. */
export function cleanPrice(p: ConsignmentPriceInput | TripPriceInput, allowQuote: boolean): ConsignmentPriceInput {
  const source = p?.source;
  if (source === "TARIFF") return { source };
  if (source === "QUOTE" && allowQuote) return { source };
  if (source === "MANUAL") {
    const total = (p as { total?: unknown }).total;
    if (typeof total !== "number" || !Number.isFinite(total) || total <= 0) throw bad("The agreed price must be a number above 0");
    const currency = (p as { currency?: unknown }).currency;
    if (currency !== "CZK" && currency !== "EUR") throw bad("The currency must be CZK or EUR");
    return { source, total: roundToStep(total, 0.01), currency, reason: cleanReason((p as { reason?: unknown }).reason, "the reason for the agreed price") };
  }
  throw bad(allowQuote ? "The price source must be TARIFF, QUOTE or MANUAL" : "The price source must be TARIFF or MANUAL");
}

/**
 * An edit's agreed price that is not the one stored: another total, currency or reason, or an agreed
 * price where the stored one came from elsewhere. An agreed price has no source to price it again
 * from, so a changed one is the new price itself - it was kept silently unless "Price again" was
 * ticked (mock test run F2). `price` is cleaned (cleanPrice): the total rounded, the reason trimmed.
 */
export function agreedPriceChanged(price: ConsignmentPriceInput, stored: Pick<PriceSnapshot, "source" | "total" | "currency" | "overrideReason"> | null): boolean {
  if (price.source !== "MANUAL") return false;
  if (!stored || stored.source !== "MANUAL") return true;
  return price.total !== stored.total || price.currency !== stored.currency || price.reason !== (stored.overrideReason ?? "");
}

/** The consignment fields of a create or an update, checked and normalised; throws invalid_argument. */
export function cleanFields(f: ConsignmentFields, olderAdrAsStored = false, storedAdrClass: string | null = null): ConsignmentFields {
  if (typeof f.pickupDate !== "string" || !isRealYmd(f.pickupDate)) throw bad("The pick-up date must be a date like 2026-12-31");
  const pickupTime = f.pickupTime === null || f.pickupTime === undefined || f.pickupTime === "" ? null : String(f.pickupTime).trim();
  if (pickupTime !== null && !HHMM.test(pickupTime)) throw bad("The pick-up time must be a time like 14:30");
  const serviceLevel = f.serviceLevel === null || f.serviceLevel === undefined ? null : f.serviceLevel;
  if (serviceLevel !== null && !SERVICE_LEVEL_CODES.includes(serviceLevel)) throw bad("Unknown service level");
  const quoteNumber = f.quoteNumber ? text(f.quoteNumber, "The quote number", 50) || null : null;
  const price = cleanPrice(f.price, true);
  if (price.source === "TARIFF" && !serviceLevel) throw bad("Pricing from the tariff needs a service level");
  if (price.source === "QUOTE" && !quoteNumber) throw bad("Pricing from a quote needs the quote number");
  const load = cleanLoad(f.load, olderAdrAsStored, storedAdrClass);
  const delivery = cleanStop(f.delivery, "delivery");
  // A B2C delivery is always announced (avizace) to the consignee.
  if (load.b2c) delivery.avizaceRequired = true;
  const scope = f.scope === undefined || f.scope === null ? "FTL" : f.scope;
  if (scope !== "FTL" && scope !== "LTL") throw bad("The scope must be FTL or LTL");
  const ltl = scope === "LTL";
  // Dangerous goods go FTL only (Owl Council 3, D28): a groupage run, our hub and the partners are not set up for ADR.
  if (ltl && load.adr) throw bad("Dangerous goods (ADR) go FTL only: book them as a full truck");
  const partner = ltl && f.partnerHaulierCustomerId ? String(f.partnerHaulierCustomerId) : null;
  if (partner !== null && !isUuid(partner)) throw bad("Unknown partner haulier");
  const lastMile = ltl ? (f.lastMile ?? "OWN_RUN") : null;
  if (lastMile !== null && lastMile !== "OWN_RUN" && lastMile !== "PARTNER") throw bad("The last mile must be OWN_RUN or PARTNER");
  return {
    quoteNumber,
    serviceLevel,
    pickupDate: f.pickupDate,
    pickupTime,
    pickup: cleanStop(f.pickup, "pick-up"),
    delivery,
    load,
    price,
    scope,
    selfDelivered: ltl && f.selfDelivered === true,
    lastMile,
    partnerHaulierCustomerId: lastMile === "PARTNER" ? partner : null,
  };
}

/** Plates as stored: upper case, no spaces or dashes ("1ab 2345" → "1AB2345"). */
export const normalisePlate = (v: unknown): string => {
  const s = typeof v === "string" ? v.toUpperCase().replace(/[\s-]+/g, "") : "";
  if (s.length > 15) throw bad("A plate can be at most 15 characters long");
  return s;
};

/**
 * A Pick-up PIN as typed for printing: digits only, 4 to 6 - the same as the transport order screen and the warehouse
 * gate's PIN check, so a printed PIN is one the gate takes; null when none. Never stored.
 */
export function cleanPin(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  const pin = typeof v === "string" ? v.trim() : "";
  if (!/^\d{4,6}$/.test(pin)) throw bad("The Pick-up PIN must be 4 to 6 digits");
  return pin;
}

// ---- references ----------------------------------------------------------------------------------

/** The Prague calendar year of `date`. */
export function truckingRefYear(date: Date): number {
  return Number(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Prague", year: "numeric" }).format(date));
}

export const MAX_REF_NUMBER = 999_999;

/** TCZ2026000001 / LCZ2026000001 */
export const formatTruckingRef = (sequence: "TCZ" | "LCZ", year: number, n: number) => `${sequence}${year}${String(n).padStart(6, "0")}`;

// ---- status --------------------------------------------------------------------------------------

/** What the status of a consignment is worked out from. */
export interface ConsignmentFacts {
  cancelledAt: Date | null;
  tripId: string | null;
  orderSentAt: Date | null;
  confirmedAt: Date | null;
  pickedUpAt: Date | null;
  deliveredAt: Date | null;
  podReceivedAt: Date | null;
  readyToBillAt: Date | null;
  /** The FTL order changed after it was sent and is not sent again yet (Test Council S10-01) */
  orderChanged?: boolean;
}

/**
 * Test Council S10-01: a sent order that was changed (the load turned ADR, a new date or place) went
 * out again only if someone remembered - the haulier could confirm it on its old link and the desk
 * could stamp Confirmed or Picked up, and the ADR, cover and screening checks of the send never ran
 * on the changed order. Until it is recorded as sent again nothing moves the order on.
 */
export const ORDER_CHANGED_SEND_FIRST = "The transport order was changed after it was sent: record it as sent again first — the new send runs the safety checks and the haulier confirms it again";
/** A haulier stopped for a reason of ours it is not told (a sanctions hit, Test Council S10-Q1): it calls the desk. */
export const ORDER_ON_HOLD_HAULIER = "This order is on hold: please call our dispatcher / Objednávka je pozastavena: zavolejte prosím našemu dispečerovi";
/** The same, as the haulier reads it on its link or in the portal (it is not told our reasons). */
export const ORDER_CHANGED_HAULIER = "This order was changed: wait for the new order / Objednávka byla změněna: vyčkejte na novou objednávku";

/** The status the stamps and the trip give a consignment (the latest step reached). */
export function consignmentStatus(c: ConsignmentFacts): ConsignmentStatus {
  if (c.cancelledAt) return "CANCELLED";
  if (c.readyToBillAt) return "READY_TO_BILL";
  if (c.podReceivedAt) return "POD_RECEIVED";
  if (c.deliveredAt) return "DELIVERED";
  if (c.pickedUpAt) return "PICKED_UP";
  if (c.confirmedAt) return "CONFIRMED";
  if (c.tripId && c.orderSentAt) return "ORDERED";
  if (c.tripId) return "PLANNED";
  return "BOOKED";
}

/** The status of an FTL trip from its own state and its one consignment. */
export function tripStatus(t: { cancelledAt: Date | null; orderSentAt: Date | null; confirmedAt: Date | null }, c: Pick<ConsignmentFacts, "pickedUpAt" | "deliveredAt"> | null): TripStatus {
  if (t.cancelledAt) return "CANCELLED";
  if (c?.deliveredAt) return "DONE";
  if (c?.pickedUpAt) return "IN_TRANSIT";
  if (t.confirmedAt) return "CONFIRMED";
  if (t.orderSentAt) return "ORDERED";
  return "DRAFT";
}

/** Why a stamp may not be set now (in this order of the lifecycle), or null when it may. */
export function stampRefusal(kind: StampKind, c: ConsignmentFacts, opts: { hasPod: boolean; manager: boolean }): string | null {
  if (c.cancelledAt) return "The consignment is cancelled";
  switch (kind) {
    case "confirmed":
      if (c.orderChanged) return ORDER_CHANGED_SEND_FIRST;
      return c.tripId && c.orderSentAt ? null : "Send the transport order first";
    case "pickedUp":
      if (c.orderChanged) return ORDER_CHANGED_SEND_FIRST;
      return c.tripId && c.orderSentAt ? null : "Send the transport order before stamping the pick-up";
    case "delivered":
      return c.pickedUpAt ? null : "Stamp the pick-up first";
    case "podReceived":
      if (!c.deliveredAt) return "Stamp the delivery first";
      if (!opts.hasPod && !opts.manager) return "Upload the POD first (a manager may stamp it without one)";
      return null;
  }
}

/** Why a stamp may not be voided (a later stamp stands on it), or null. */
export function voidRefusal(kind: StampKind, c: ConsignmentFacts): string | null {
  const after: Record<StampKind, Date | null> = {
    confirmed: c.pickedUpAt,
    pickedUp: c.deliveredAt,
    delivered: c.podReceivedAt,
    podReceived: null,
  };
  return after[kind] ? "Void the later stamp first" : null;
}

/** The time a stamp is recorded at: now, or a past time within STAMP_BACKDATE_DAYS (not in the future). */
export function stampTime(at: string | null | undefined, now: Date): Date {
  if (at === null || at === undefined || at === "") return now;
  const t = Date.parse(at);
  if (Number.isNaN(t)) throw bad("The stamp time must be a date and time");
  if (t > now.getTime() + FUTURE_SKEW_MS) throw bad("The stamp time cannot be in the future");
  if (t < now.getTime() - STAMP_BACKDATE_DAYS * 86_400_000) throw bad(`The stamp time can be at most ${STAMP_BACKDATE_DAYS} days back`);
  return new Date(t);
}

/**
 * The delivery time a haulier gives with its POD for a delivery not stamped yet (Test Council S6-03, S6-05). Hauliers
 * send PODs days later, often with their invoice, so the dispatcher's 7 days back do not apply: the time may go back to
 * `earliest` (earliestDelivery) but never before it (it becomes the job's delivery date and the customer invoice's tax
 * date) and never into the future. Said in both languages: the haulier's pages are Czech and English.
 */
export function haulierDeliveryTime(at: string | null | undefined, now: Date, earliest: EarliestDelivery): Date {
  if (at === null || at === undefined || at === "") throw bad(POD_DELIVERED_AT_NEEDED);
  const t = Date.parse(at);
  if (Number.isNaN(t)) throw bad(POD_DELIVERED_AT_NEEDED);
  if (t > now.getTime() + FUTURE_SKEW_MS) throw bad("The delivery time cannot be in the future / Čas doručení nemůže být v budoucnosti");
  if (t < earliest.at.getTime()) {
    const when = stampDayTime(earliest.at);
    throw bad(
      earliest.what === "PICKUP"
        ? `The delivery cannot be before the pick-up (${when}, Prague time) / Doručení nemůže být před nakládkou (${when}, čas v Praze)`
        : earliest.what === "ORDER_SENT"
          ? `The delivery cannot be before this order was sent (${when}, Prague time) / Doručení nemůže být před odesláním této objednávky (${when}, čas v Praze)`
          : `The delivery cannot be before the pick-up day (${when.slice(0, 10)}) / Doručení nemůže být před dnem nakládky (${when.slice(0, 10)})`,
    );
  }
  return new Date(t);
}

export interface EarliestDelivery {
  at: Date;
  what: "PICKUP" | "PICKUP_DAY" | "ORDER_SENT";
}

/**
 * The earliest moment a haulier's delivery time may name (Test Council S6-05): the pick-up as stamped; without one,
 * the start of the planned pick-up day (Prague) or the moment the order was sent, whichever is earlier - a truck that
 * loads a day early is real, a delivery before the order existed and before its pick-up day is a typing error.
 */
export function earliestDelivery(pickedUpAt: Date | null, pickupDay: string, orderSentAt: Date | null): EarliestDelivery {
  if (pickedUpAt) return { at: pickedUpAt, what: "PICKUP" };
  const dayStart = businessInstant(pickupDay, "00:00");
  return orderSentAt && orderSentAt < dayStart ? { at: orderSentAt, what: "ORDER_SENT" } : { at: dayStart, what: "PICKUP_DAY" };
}

/** "15.10.2026 10:30" in Prague time, for a sentence a haulier reads in either language. */
const stampDayTime = (d: Date): string => {
  const day = businessDay(d);
  return `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)} ${businessTime(d)}`;
};

// ---- margin --------------------------------------------------------------------------------------

export interface MarginFacts {
  marginCzk: number | null;
  marginPercent: number | null;
  belowFloor: boolean;
}

/** Margin of the sell over the buy price, against the floor; nothing to judge without both. */
export function marginOf(sellCzk: number | null, buyCzk: number | null, floor: { percent: number; minAmountCzk: number }): MarginFacts {
  if (sellCzk === null || buyCzk === null) return { marginCzk: null, marginPercent: null, belowFloor: false };
  const marginCzk = roundToStep(sellCzk - buyCzk, 0.01);
  const marginPercent = sellCzk > 0 ? roundToStep((marginCzk / sellCzk) * 100, 0.01) : null;
  const belowFloor = (marginPercent !== null && marginPercent < floor.percent) || marginCzk < floor.minAmountCzk;
  return { marginCzk, marginPercent, belowFloor };
}

/** An approval covers the margin as it is now when the margin is not worse than the one approved. */
export function approvalCovers(approval: { marginCzk: number | null } | null, marginCzk: number | null): boolean {
  if (!approval) return false;
  if (approval.marginCzk === null || marginCzk === null) return true;
  return marginCzk >= approval.marginCzk - 0.005;
}

// ---- attention -----------------------------------------------------------------------------------

/** What the worklist needs to know of a consignment. */
export interface AttentionFacts extends ConsignmentFacts {
  status: ConsignmentStatus;
  pickupDate: string;
  promisedDate: string | null;
  /** Its service level: an Express fixed date one without its agreed day is named (mock council R24) */
  serviceLevel?: string | null;
  belowFloor: boolean;
  marginApproved: boolean;
  marginCzk: number | null;
  tripRejectedAt: Date | null;
  /** The texts of the consignment's notices (a price change after the invoice, a credit from the haulier, …) */
  notices?: string[];
  /** What the rate engine priced on a fallback (a missing or an earlier month's fuel index) */
  findings?: string[];
  /** Our team checked the POD (Owl Council 3, R9 · C2): a POD in and not checked needs attention */
  podCheckedAt?: Date | null;
  /** FTL or LTL: "not confirmed" is an FTL trip's (an LTL consignment's orders go per run) */
  scope?: ConsignmentScope;
  /** The Express hour it is promised by ("10:00") */
  promisedTime?: string | null;
  /** The sanctions screening of the customer and the trip's haulier, before the pick-up (Owl Council 3, C7) */
  screening?: ScreeningFacts;
  /** Moves of the promise, the customer to be told of the last untold one (D11) */
  promiseChanges?: PromiseChange[] | null;
  /** The order changed after it was sent and is not sent again yet: what changed (R5 · S2) */
  orderChanges?: string[] | null;
  /** "HH:MM" agreed at booking, and the loading window's end (ISO, Prague): when no pick-up is a no-show */
  pickupTime?: string | null;
  pickupWindowTo?: string | null;
  /** No goods value on the booking: the haulier's cover is then not checked at the send (Test Council S10-Q2) */
  goodsValueMissing?: boolean;
  /** The trip has no truck plate or driver yet - the haulier confirmed with "not known yet", or by phone (S10-Q3) */
  truckMissing?: boolean;
  /** A window agreed with the consignee after the pick-up that the haulier's order does not say (S8-04) */
  windowNotOnOrder?: boolean;
}

/** Test Council S10-Q2: the goods value stays optional, but the desk is told before the send that nothing is checked. */
export const NO_GOODS_VALUE = "No goods value: the haulier's cargo cover is not checked — give it in Edit";
/** Test Council S10-Q3: a Confirm with "not known yet" keeps the chase. */
export const TRUCK_NOT_GIVEN = "Confirmed without the truck or the driver: ask the haulier and fill them in on the trip";
/** Test Council S8-04: after the pick-up the order cannot go out again, so the driver is told. */
export const WINDOW_NOT_ON_ORDER = "Unloading window agreed after the pick-up is not on the haulier's order: tell the driver";

// ---- the first promise (Owl Council 3, M4 · H10, D11) -------------------------------------------

export const PROMISE_REASON_NEEDED = "The promised delivery day moves: say why (the first promise is kept, on-time is measured against it, and the customer is told)";

/** A promise that holds - FTL always; LTL once the gate-in made it final (an Express fixed date's agreed day at once). */
export const promiseIsFinal = (scope: ConsignmentScope, serviceLevel: string | null | undefined, promisedFinal: boolean, date: string | null) =>
  !!date && (scope !== "LTL" || serviceLevel === "EXP_FIXED" || promisedFinal);

export interface PromiseState {
  scope: ConsignmentScope;
  promisedDate: string | null;
  promisedTime: string | null;
  firstPromisedDate: string | null;
  firstPromisedTime: string | null;
  promiseChanges: PromiseChange[];
  /** When it was booked: a mistake corrected on that Prague day makes a new first promise (Test Council S9-Q1) */
  bookedAt?: Date | null;
}

export const PROMISE_CAUSES: readonly PromiseCause[] = ["CUSTOMER", "US", "HAULIER", "CORRECTION"];
export const PROMISE_CAUSE_UNKNOWN = "Say who asked for the move: the customer, us, the haulier, or a booking mistake put right";

/** Who asked for the move, as sent with an edit; null when nothing was sent (the move then counts against us, as before). */
export function cleanPromiseCause(raw: unknown): PromiseCause | null {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "string" || !PROMISE_CAUSES.includes(raw as PromiseCause)) throw bad(PROMISE_CAUSE_UNKNOWN);
  return raw as PromiseCause;
}

/** A stored consignment's promise as promiseMove reads it. */
export const promiseStateOf = (c: {
  scope: ConsignmentScope;
  promisedDate: string | null;
  promisedTime?: string | null;
  firstPromisedDate?: string | null;
  firstPromisedTime?: string | null;
  promiseChanges?: PromiseChange[] | null;
  createdAt?: Date | null;
}): PromiseState => ({
  scope: c.scope,
  promisedDate: c.promisedDate,
  promisedTime: c.promisedTime ?? null,
  firstPromisedDate: c.firstPromisedDate ?? null,
  firstPromisedTime: c.firstPromisedTime ?? null,
  promiseChanges: c.promiseChanges ?? [],
  bookedAt: c.createdAt ?? null,
});

/**
 * What a new promise does to the kept ones: the first final promise (FTL always; LTL once the gate-in
 * made it final) is kept as the first; a later move is recorded with its reason - required - and
 * the customer is to be told. An estimate (LTL before the gate-in) keeps nothing. `{}` = nothing to write.
 *
 * `cause` says who asked for the move (Test Council S9-Q1 (b)). On-time is measured against the first
 * promise (D11), so a move counts against us - except the two that are nobody's lateness: the customer
 * asked for another day, or a booking mistake was put right on the day it was booked. Those make a new
 * first promise; the move itself stays in the list, with its reason. No cause = as before: it counts.
 */
export function promiseMove(
  c: PromiseState,
  next: { date: string | null; time: string | null; final: boolean },
  reason: string | null | undefined,
  by: string,
  at: Date,
  cause: PromiseCause | null = null,
): Partial<Pick<PromiseState, "firstPromisedDate" | "firstPromisedTime" | "promiseChanges">> {
  if (!next.final || !next.date) return {};
  if (!c.firstPromisedDate) return { firstPromisedDate: next.date, firstPromisedTime: next.time };
  if (next.date === c.promisedDate && next.time === c.promisedTime) return {};
  const why = typeof reason === "string" ? reason.trim() : "";
  if (why.length < 3) throw bad(PROMISE_REASON_NEEDED);
  const resetsFirst = cause === "CUSTOMER" || (cause === "CORRECTION" && !!c.bookedAt && businessDay(c.bookedAt) === businessDay(at));
  const change: PromiseChange = {
    at: at.toISOString(),
    by,
    from: c.promisedDate,
    fromTime: c.promisedTime,
    to: next.date,
    toTime: next.time,
    reason: why.slice(0, MAX_REASON),
    toldAt: null,
    toldBy: null,
    ...(cause ? { cause, resetsFirst } : {}),
  };
  return { promiseChanges: [...c.promiseChanges, change], ...(resetsFirst ? { firstPromisedDate: next.date, firstPromisedTime: next.time } : {}) };
}

/**
 * The pick-up day a haulier's order is measured by on its scorecard ("Picked up on time"), kept on the copy
 * of each order sent (Test Council S9-Q3 (c)): the day this order says - unless the day moved since the
 * order before only because the haulier asked ("we come tomorrow"): then the earlier day still counts. A
 * move anyone else asked for (the customer, us, a correction, or one with no cause kept) starts anew.
 */
export function measuredLoadDay(
  previous: { at: string; loadOn?: string; measuredLoadOn?: string } | null | undefined,
  loadOn: string,
  changes: readonly PromiseChange[] | null | undefined,
): string {
  if (!previous?.measuredLoadOn || !previous.loadOn || previous.loadOn === loadOn) return previous?.measuredLoadOn ?? loadOn;
  const since = (changes ?? []).filter((x) => x.at > previous.at);
  return since.length > 0 && since.every((x) => x.cause === "HAULIER") ? previous.measuredLoadOn : loadOn;
}

const promiseWords = (date: string | null, time: string | null) => (date ? `${weekdayDate(date)}${time ? ` by ${time}` : ""}` : "no day");

/** The move the customer is not told of yet, as Needs attention says it; null when none. */
export function promiseUntoldText(changes: readonly PromiseChange[] | null | undefined): string | null {
  const last = [...(changes ?? [])].reverse().find((x) => !x.toldAt);
  return last ? `Promised day moved from ${promiseWords(last.from, last.fromTime)} to ${promiseWords(last.to, last.toTime)} (${last.reason}): tell the customer` : null;
}

// ---- what the haulier confirms (Owl Council 3, C5 · H8, D27) -------------------------------------

/** The truck and driver the haulier gives at Confirm, and its acceptance of our conditions. */
export interface ConfirmDetails {
  tractorPlate: string;
  trailerPlate: string;
  driverName: string;
  driverPhone: string;
  /** The conditions' version accepted; 0 when none are set yet */
  conditionsVersion: number;
  /** "Not known yet" (Test Council S10-Q3): confirmed without the truck or the driver; Needs attention chases them */
  vehicleLater?: boolean;
}

export const CONDITIONS_NOT_ACCEPTED = "Accept our carrier conditions to confirm the order";
/** Test Council S10-04: the version accepted is the one the haulier read, never a newer one saved meanwhile. */
export const CONDITIONS_CHANGED = "Our carrier conditions changed since you opened the order: reload the page and read them again / Naše přepravní podmínky se mezitím změnily: načtěte stránku znovu a přečtěte si je";
/** Test Council S8-11: a Confirm from a page opened before the order was sent again is of the old order. */
export const ORDER_SENT_AGAIN = "This order was sent again since you opened it: reload the page and read it again / Objednávka byla mezitím odeslána znovu: načtěte stránku a přečtěte si ji";

/**
 * What a Confirm must give (D27): the truck's plate, the driver's name and phone (the trailer's
 * plate when there is one), and - once we have our own conditions - their acceptance.
 */
export function cleanConfirmDetails(
  input: {
    tractorPlate?: unknown;
    trailerPlate?: unknown;
    driverName?: unknown;
    driverPhone?: unknown;
    acceptConditions?: unknown;
    /** The conditions' version the haulier's page showed (S10-04); a page that sends none is taken as it was before */
    conditionsVersion?: unknown;
    /** "Not known yet": the truck and driver follow (S10-Q3) */
    vehicleLater?: unknown;
  },
  conditionsVersion: number,
): ConfirmDetails {
  // A haulier often confirms the day before, not knowing its truck or driver; made to type them it
  // types "TBA" and the plate goes to the job's timeline (Test Council S10-Q3). With the tick, what
  // it does give is still checked; the rest is chased before the pick-up.
  const later = input.vehicleLater === true;
  const tractorPlate = normalisePlate(input.tractorPlate);
  if (!tractorPlate && !later) throw bad("Give the truck's registration plate");
  const trailerPlate = normalisePlate(input.trailerPlate);
  const driverName = typeof input.driverName === "string" ? input.driverName.trim() : "";
  if (driverName.length > 100 || (driverName.length < 2 && !(later && !driverName))) throw bad("Give the driver's name");
  const driverPhone = typeof input.driverPhone === "string" ? input.driverPhone.trim() : "";
  if (driverPhone || !later) {
    if (!/^\+?[0-9 ()/-]{6,40}$/.test(driverPhone)) throw bad("Give the driver's phone, e.g. +420 777 123 456");
    const czech = czechPhoneProblem(driverPhone);
    if (czech) throw bad(`Driver phone: ${czech}`);
  }
  if (typeof input.conditionsVersion === "number" && input.conditionsVersion !== conditionsVersion) throw bad(CONDITIONS_CHANGED);
  if (conditionsVersion > 0 && input.acceptConditions !== true) throw bad(CONDITIONS_NOT_ACCEPTED);
  return { tractorPlate, trailerPlate, driverName, driverPhone, conditionsVersion, ...(later && (!tractorPlate || !driverName || !driverPhone) ? { vehicleLater: true } : {}) };
}

// ---- sanctions screening (Owl Council 3, C7) -----------------------------------------------------

/** Where the customer and the trip's haulier stand on the sanctions screening ("unread": not asked). */
export interface ScreeningFacts {
  customer?: ScreeningRead;
  haulier?: ScreeningRead;
  haulierName: string;
}

const SCREENING_WORDS: Partial<Record<ScreeningRead, string>> = {
  match: "its sanctions screening found a match",
  possible_match: "its sanctions screening found a possible match",
  none: "not screened against the sanctions lists",
  due: "its sanctions screening is over a year old",
  // Renamed, or another VAT number or country, after a clear screening (Review money minor 14).
  changed: "its name, VAT number or country changed after its sanctions screening",
};

/** What Needs attention says of the screening before the pick-up; nothing when clear or not read. */
export function screeningReasons(s: ScreeningFacts | undefined): string[] {
  if (!s) return [];
  const out: string[] = [];
  const customer = s.customer ? SCREENING_WORDS[s.customer] : undefined;
  if (customer) out.push(`Customer: ${customer}`);
  const haulier = s.haulier ? SCREENING_WORDS[s.haulier] : undefined;
  if (haulier) out.push(`${s.haulierName || "Haulier"}: ${haulier}`);
  return out;
}

/** What the haulier's order says, as a change after sending names it (Owl Council 3, R5 · S2). */
export const ORDER_FIELD_LABEL: Record<string, string> = {
  pickupDate: "pick-up date",
  pickupTime: "pick-up time",
  pickup: "loading place",
  // Test Council S8-07: a new phone, reference or note read "unloading place", like a new address.
  pickupDetails: "loading details",
  delivery: "unloading place",
  deliveryDetails: "unloading details",
  // S8-04: a window agreed with the consignee after the order went out.
  deliveryWindow: "unloading window",
  load: "load",
  // S8-07 · S10-14: the order prints no goods value - a new one matters only when it is above the haulier's cover.
  goodsValue: "goods value above the haulier's cover",
  serviceLevel: "service level",
  promisedDate: "unload-by day",
  promisedTime: "unload-by hour",
  vehicleTypeCode: "vehicle",
};

/** A stop's fields that say who to ask for and what to quote, not where and when the truck goes. */
const STOP_DETAILS: readonly string[] = ["contactName", "contactPhone", "reference", "notes", "avizaceRequired", "siteId", "id", "kind", "actualArrival", "actualDeparture"];
const withoutKeys = (o: object | null | undefined, keys: readonly string[]) =>
  JSON.stringify(Object.entries(o ?? {}).filter(([k]) => !keys.includes(k)).sort(([a], [b]) => a.localeCompare(b)));

/** Whether only a stop's contact, reference or notes differ: its place and window are the same. */
export const sameStopPlace = (a: object | null | undefined, b: object | null | undefined): boolean => withoutKeys(a, STOP_DETAILS) === withoutKeys(b, STOP_DETAILS);

const GOODS_VALUE: readonly string[] = ["goodsValue", "goodsValueCurrency"];
/** A load as the order prints it: without the goods value; an older load's missing value reads as none. */
const printedLoad = (l: object | null | undefined) =>
  withoutKeys({ adrShippingName: "", adrTunnelCode: "", adrQuantity: "", ...Object.fromEntries(Object.entries(l ?? {}).filter(([, v]) => v !== undefined)) }, GOODS_VALUE);

/**
 * The changed fields of an edit as the haulier's order sees them (Test Council S8-07 · S10-14): a
 * stop whose place and window stand is "details"; a load that differs in its goods value alone is
 * no change of the order (`goodsValueOnly`: the caller checks it against the haulier's cover instead).
 */
export function orderChangeKeys(
  changed: Iterable<string>,
  before: { pickup?: object | null; delivery?: object | null; load?: object | null },
  after: { pickup?: object | null; delivery?: object | null; load?: object | null },
): { keys: string[]; goodsValueOnly: boolean } {
  const keys: string[] = [];
  let goodsValueOnly = false;
  for (const k of changed) {
    if (k === "pickup" || k === "delivery") keys.push(sameStopPlace(before[k], after[k]) ? `${k}Details` : k);
    else if (k === "load" && printedLoad(before.load) === printedLoad(after.load)) goodsValueOnly = true;
    else keys.push(k);
  }
  return { keys, goodsValueOnly };
}

/** The order's own fields among the changes (labels, in ORDER_FIELD_LABEL's order); [] when none. */
export function orderChangesOf(changed: Iterable<string>, before: readonly string[] = []): string[] {
  const keys = new Set(changed);
  const labels = Object.entries(ORDER_FIELD_LABEL)
    .filter(([k]) => keys.has(k))
    .map(([, l]) => l);
  return labels.length ? [...new Set([...before, ...labels])] : [];
}

/** The order changed after it was sent: Needs attention says so until it is sent again. */
export const sendAgainText = (changes: readonly string[]) =>
  `Changed after the transport order was sent (${changes.join(", ") || "the order"}): record it as sent again — the haulier confirms it again`;

/** The haulier has the transport order and has not confirmed it (Owl Council 3, R3). */
export const NOT_CONFIRMED = "Ordered, not confirmed by the haulier";

/** Working days after the delivery when a missing POD shows in "POD missing" and in Needs attention. */
export const POD_MISSING_WORKING_DAYS = 2;

/** Delivered more than 2 working days before `today` (Prague) and no POD. */
export function podMissing(c: Pick<ConsignmentFacts, "deliveredAt" | "podReceivedAt" | "cancelledAt">, today: string, extraHolidays: readonly string[] = []): boolean {
  if (!c.deliveredAt || c.podReceivedAt || c.cancelledAt) return false;
  return addWorkingDays(businessDay(c.deliveredAt), POD_MISSING_WORKING_DAYS, extraHolidays) < today;
}

/** An Express fixed date consignment with no agreed day (one booked before it was asked). */
export const FIXED_DAY_MISSING = "Express fixed date without the agreed delivery day: give it in Edit";

/**
 * Plain-English reasons the consignment needs someone now ([] when none). `today` is the Prague day;
 * `holidays` the company's own days off, for the next working day (Owl Council 3, R3: on a Friday
 * Monday's pick-ups are seen, and the same rules as Shipments → Managers, lib/roadWork).
 */
export function attentionReasons(c: AttentionFacts, today: string, now: Date, holidays: readonly string[] = []): string[] {
  // A notice stays until a manager clears it, also on a cancelled consignment (a cancel after the invoice).
  const notices = c.notices ?? [];
  if (c.cancelledAt) return [...notices];
  const reasons: string[] = [...notices];
  // A price on a fallback matters until the job is billed.
  // A note on a quote's price as it is (a fuel line kept as Sales changed it, Test Council S12-Q1) is no fallback: shown as written.
  if (!c.readyToBillAt) reasons.push(...(c.findings ?? []).map((f) => (f.startsWith(QUOTE_PRICE_NOTE) ? f : `Priced on a fallback: ${f}`)));
  const day: RoadDay = { today, nextWorkingDay: nextWorkingDay(today, holidays), minutes: businessMinutes(now), workingDay: isWorkingDay(today, holidays) };
  // Today and up to the next working day (a Friday: through Monday); a day already gone says so (User Council T6).
  const pickup = pickupWhen(c.pickupDate, day);
  const when = pickup === "passed" ? "date passed" : pickup === "today" ? "today" : `on ${weekdayDate(c.pickupDate)}`;
  if (c.status === "BOOKED" && pickup) reasons.push(`Pick-up ${when} and no trip`);
  if (c.status === "PLANNED" && pickup) reasons.push(`Pick-up ${when} and the transport order is not sent`);
  if (c.tripRejectedAt && !c.confirmedAt) reasons.push("The haulier rejected the transport order");
  if (c.orderChanges && BEFORE_PICKUP.includes(c.status)) reasons.push(sendAgainText(c.orderChanges));
  // Said once a trip is planned and until its order goes out: the moment the cover is checked (S10-Q2).
  if (c.goodsValueMissing && c.status === "PLANNED" && c.scope !== "LTL") reasons.push(NO_GOODS_VALUE);
  if (c.truckMissing && c.status === "CONFIRMED" && pickup) reasons.push(`${TRUCK_NOT_GIVEN} — pick-up ${when}`);
  if (c.windowNotOnOrder && c.pickedUpAt && !c.deliveredAt) reasons.push(WINDOW_NOT_ON_ORDER);
  const untold = promiseUntoldText(c.promiseChanges);
  if (untold) reasons.push(untold);
  reasons.push(...screeningReasons(c.screening));
  // Ordered and not confirmed: on the day at once, for the next working day from 14:00 (R3, M7).
  if (c.status === "ORDERED" && !c.tripRejectedAt && c.scope !== "LTL") {
    const chase = chaseNotConfirmed(c.pickupDate, day);
    if (chase) reasons.push(`${NOT_CONFIRMED} — pick-up ${chase === "urgent" ? "today" : `on ${weekdayDate(c.pickupDate)}`}`);
  }
  // A no-show is seen the same day, from the end of the loading window (R3).
  if ((c.status === "ORDERED" || c.status === "CONFIRMED") && c.pickupDate === today) {
    const by = noShowFrom(c.pickupWindowTo, c.pickupTime, c.pickupDate);
    if (day.minutes >= by) reasons.push(`No pick-up stamped by ${clockText(by)} today`);
  }
  // Late stays on the list after midnight (R3).
  if (isLate(c.promisedDate, !!c.deliveredAt, today, c.promisedTime ?? null, day.minutes)) {
    const promised = c.promisedDate === today ? `today by ${c.promisedTime}` : `${weekdayDate(c.promisedDate!)}${c.promisedTime ? ` by ${c.promisedTime}` : ""}`;
    reasons.push(`Late: promised ${promised}, not delivered`);
  }
  if (c.belowFloor && !c.marginApproved) reasons.push("Margin below the floor: needs a manager's approval");
  if (c.marginCzk !== null && c.marginCzk < 0) reasons.push("Negative margin");
  if ((c.status === "ORDERED" || c.status === "CONFIRMED") && c.pickupDate < today) reasons.push("Pick-up date passed and no pick-up stamped");
  // One booked before the agreed day was asked (User Council Q13) has none; its edits pass without
  // it, so it is found here before its delivery day (mock council R24, X-4). After the pick-up the
  // day can no longer be given, so it is not asked for then.
  if (c.serviceLevel === "EXP_FIXED" && !c.promisedDate && BEFORE_PICKUP.includes(c.status)) reasons.push(FIXED_DAY_MISSING);
  // The same working-day rule as the POD missing chip, the KPI and Shipments → Managers (a Friday delivery is not missing on Monday).
  if (podMissing(c, today, holidays)) reasons.push(`POD missing for more than ${POD_MISSING_WORKING_DAYS} working days`);
  // Only when the check is known to be missing (null): a caller that passes no check says nothing of it.
  if (c.podReceivedAt && c.podCheckedAt === null) reasons.push(POD_TO_CHECK);
  return reasons;
}

// ---- the POD check (Owl Council 3, R9 · C2) ------------------------------------------------------

/** A POD that is in and that nobody of ours has looked at yet: Billing and the haulier's payment wait for it. */
export const POD_TO_CHECK = "POD to check: look at it and accept it, clean or with remarks";
export const POD_NOT_IN = "There is no POD to check yet: stamp POD received first";
export const POD_ALREADY_CHECKED = "The POD is already checked";
/** Our warehouse noted damaged or missing pieces of the job: that is no clean delivery. */
export const HUB_NOTED_DAMAGE = "Our warehouse noted damaged or missing pieces on this job: check the POD with remarks";
const MIN_REMARKS = 3;
export const MAX_POD_REMARKS = 1000;
const REMARK_KINDS = ["DAMAGE", "SHORTAGE", "OTHER"] as const;

/** A POD check as it is stored. */
export interface PodCheckValues {
  condition: PodCondition;
  remarkKind: PodRemarkKind | null;
  remarks: string;
  /** Why clean over the haulier's "with remarks", or why without a POD file (Test Council S6-Q1, S6-Q2); "" when not given */
  reason?: string;
  /** The POD file the check was made on (Test Council S6-04); null when the caller did not say */
  documentId?: string | null;
}

/** The haulier said its POD has remarks and our check says Clean (Test Council S6-Q1 (b)): the receiver's note is not overruled silently. */
export const POD_CLEAN_REASON_NEEDED = "The haulier says this POD has remarks: say in a few words why you check it as clean (3 to 500 characters)";
/** A manager stamps POD received with no POD file (Test Council S6-Q2 (b)). */
export const POD_NO_FILE_REASON_NEEDED = "No POD file is uploaded: say in a few words why POD received is stamped without one (3 to 500 characters)";
/** The POD on record is not the file the check was made on (Test Council S6-04). */
export const POD_FILE_CHANGED = "The POD was replaced or uploaded again since you opened it: reload, look at the file on record and check it";

/** Whether the check carries the few words a reason needs. */
export const hasPodReason = (check: PodCheckValues): boolean => (check.reason ?? "").length >= MIN_REMARKS;

/** The check of a POD as given: clean, or with remarks - what they are about and what the POD says. */
export function cleanPodCheck(input: unknown): PodCheckValues {
  const p = (input && typeof input === "object" ? input : {}) as Partial<PodCheckInput>;
  const reason = typeof p.reason === "string" ? p.reason.trim() : "";
  if (reason.length > MAX_REASON) throw bad(`Keep the reason to ${MAX_REASON} characters`);
  const documentId = typeof p.documentId === "string" && isUuid(p.documentId) ? p.documentId.toLowerCase() : null;
  const said = { ...(reason ? { reason } : {}), ...(documentId ? { documentId } : {}) };
  if (p.condition === "CLEAN") return { condition: "CLEAN", remarkKind: null, remarks: "", ...said };
  if (p.condition !== "REMARKS") throw bad("Say how the POD came back: clean, or with remarks");
  if (!REMARK_KINDS.includes(p.remarkKind as PodRemarkKind)) throw bad("Say what the remarks are about: damage, shortage or other");
  const remarks = typeof p.remarks === "string" ? p.remarks.trim() : "";
  if (remarks.length < MIN_REMARKS || remarks.length > MAX_POD_REMARKS) throw bad(`Write what the POD says (${MIN_REMARKS} to ${MAX_POD_REMARKS} characters)`);
  return { condition: "REMARKS", remarkKind: p.remarkKind as PodRemarkKind, remarks, ...said };
}

/** A haulier's POD of a delivery not stamped yet says when it was delivered: the upload's own time is not it. */
export const POD_DELIVERED_AT_NEEDED = "Give the day and time of delivery / Uveďte den a čas doručení";

/** The haulier's own word on the POD it uploads: clean, or with remarks in a few words. */
export function cleanHaulierPodWord(condition: unknown, remarks: unknown): { condition: PodCondition; remarks: string } {
  if (condition === "CLEAN") return { condition: "CLEAN", remarks: "" };
  if (condition !== "REMARKS") throw bad("Say whether the CMR / delivery note has remarks / Uveďte, zda má CMR / dodací list výhrady");
  const text = typeof remarks === "string" ? remarks.trim() : "";
  if (text.length < MIN_REMARKS || text.length > MAX_POD_REMARKS) {
    throw bad(`Write the remarks (${MIN_REMARKS} to ${MAX_POD_REMARKS} characters) / Napište výhrady (${MIN_REMARKS} až ${MAX_POD_REMARKS} znaků)`);
  }
  return { condition: "REMARKS", remarks: text };
}

/** Why the POD may not be checked now as given, or null. `hubNotedDamage`: our warehouse has an open Damaged / Short exception for the job. */
export function podCheckRefusal(c: { podReceivedAt: Date | null; podCheckedAt: Date | null; cancelledAt: Date | null }, check: PodCheckValues, hubNotedDamage: boolean): string | null {
  if (c.cancelledAt) return "The consignment is cancelled";
  if (!c.podReceivedAt) return POD_NOT_IN;
  if (c.podCheckedAt) return POD_ALREADY_CHECKED;
  if (hubNotedDamage && check.condition === "CLEAN") return HUB_NOTED_DAMAGE;
  return null;
}

/** The delivery exception a POD with remarks opens: its kind and description. */
export const podRemarksException = (check: PodCheckValues): { kind: PodRemarkKind; description: string } => ({
  kind: check.remarkKind ?? "OTHER",
  description: `Remarks on the POD: ${check.remarks}`.slice(0, MAX_POD_REMARKS + 20),
});

// ---- transport order -------------------------------------------------------------------------------

/**
 * Why a transport order may not be printed or sent now, or null: the consignment or trip is
 * cancelled, the margin is below the floor without a manager's approval, or the haulier is
 * blocked (its block issues named).
 */
export function transportOrderRefusal(o: {
  consignmentCancelled: boolean;
  tripCancelled: boolean;
  belowFloor: boolean;
  marginApproved: boolean;
  haulierName: string;
  haulierBlockIssues: string[];
  /** Dangerous goods on the order (Owl Council 3, C3, D28), and what they need before it goes out */
  adr?: { haulierAdrCapable: boolean; documentOnFile: boolean; safetyAdviserNamed: boolean; ltl: boolean } | null;
}): string | null {
  if (o.consignmentCancelled) return "The consignment is cancelled";
  if (o.tripCancelled) return "The trip is cancelled";
  if (o.belowFloor && !o.marginApproved) return "The margin is below the floor: a manager must approve it before the transport order goes out";
  if (o.haulierBlockIssues.length) return `${o.haulierName} cannot be used: ${o.haulierBlockIssues.join("; ")}`;
  if (o.adr) {
    if (o.adr.ltl) return "Dangerous goods (ADR) go FTL only: they cannot go on a groupage run";
    if (!o.adr.haulierAdrCapable) return `${o.haulierName} is not approved as ADR-capable`;
    if (!o.adr.safetyAdviserNamed) return "Dangerous goods: name the company's ADR safety adviser in Trucking settings first";
    if (!o.adr.documentOnFile) return "Dangerous goods: upload the ADR transport document (Documents) before the order goes out";
  }
  return null;
}

/**
 * Why a full truck's order may not be recorded as sent now though it may be printed, or null: after the pick-up only an
 * order changed since (a return to the sender, another unloading place) goes out again, after the delivery none does - as
 * the "Record as sent again…" button says (web consignmentActions).
 */
export function resendRefusal(trip: { orderChangedAt: Date | null }, c: { pickedUpAt: Date | null; deliveredAt: Date | null }): string | null {
  if (c.deliveredAt) return "Already delivered: the transport order is not sent any more";
  if (c.pickedUpAt && !trip.orderChangedAt) return "Already picked up: the transport order is sent again only when it changed";
  return null;
}

/** The transport-order e-mail text with {orderRef}, {haulier} and {date} filled in. */
export const fillOrderText = (template: string, v: { orderRef: string; haulier: string; date: string }) =>
  template.replace(/\{orderRef\}/g, v.orderRef).replace(/\{haulier\}/g, v.haulier).replace(/\{date\}/g, v.date);

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Recipients of a transport order: valid addresses, at most 10. */
export function cleanRecipients(to: unknown): string[] {
  const list = Array.isArray(to) ? to.map((x) => (typeof x === "string" ? x.trim() : "")).filter(Boolean) : [];
  if (list.length > 10) throw bad("At most 10 recipients");
  const wrong = list.find((a) => !EMAIL.test(a));
  if (wrong) throw bad(`"${wrong}" is not an e-mail address`);
  return [...new Set(list)];
}
