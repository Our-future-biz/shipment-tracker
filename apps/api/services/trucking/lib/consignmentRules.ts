import { APIError } from "encore.dev/api";
import { businessMinutes, isRealYmd } from "../../../lib/businessDate";
import { czechPhoneProblem } from "../../../lib/phone";
import { chaseNotConfirmed, clockText, isLate, noShowFrom, pickupWhen, weekdayDate, type RoadDay } from "../../../lib/roadWork";
import type { ScreeningRead } from "./haulierScreening";
import { nextWorkingDay } from "../../../lib/workingDays";
import { isUuid } from "../../../lib/uuid";
import { normaliseCzPostcode } from "./haulierRules";
import { SERVICE_LEVEL_CODES } from "./settingsRules";
import { roundToStep } from "./rateEngine";
import type {
  ConsignmentFields,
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
  "You booked this consignment or planned its trip: another manager approves its margin below the floor (nobody approves their own margin)";

/** True when the user booked the consignment or planned its trip: their own margin, approved by another manager. */
export function ownMargin(userId: string | null | undefined, c: { createdByUserId: string | null }, trip: { createdByUserId: string | null } | null): boolean {
  if (!userId) return false;
  return c.createdByUserId === userId || trip?.createdByUserId === userId;
}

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

/** The load as stored; ADR needs a UN number (4 digits) and a class. */
export function cleanLoad(l: LoadInput): LoadInput {
  if (!l || typeof l !== "object") throw bad("The load is required");
  const adr = l.adr === true;
  const adrUn = adr ? text(l.adrUn, "The UN number", 10).replace(/^UN\s*/i, "") : "";
  const adrClass = adr ? text(l.adrClass, "The ADR class", 10) : "";
  const adrPackingGroup = adr ? (text(l.adrPackingGroup, "The packing group", 3).toUpperCase() as LoadInput["adrPackingGroup"]) : "";
  if (adr && !/^\d{4}$/.test(adrUn)) throw bad("ADR goods need the UN number, 4 digits like 1203");
  if (adr && !adrClass) throw bad("ADR goods need the ADR class");
  if (!PACKING_GROUPS.includes(adrPackingGroup)) throw bad("The packing group must be I, II or III");
  // What the ADR transport document says (ADR 5.4.1, Owl Council 3, C3).
  const adrShippingName = adr ? text(l.adrShippingName, "The proper shipping name", 200) : "";
  const adrTunnelCode = adr ? text(l.adrTunnelCode, "The tunnel restriction code", 10).toUpperCase().replace(/[()]/g, "") : "";
  const adrQuantity = adr ? text(l.adrQuantity, "The quantity of dangerous goods", 100) : "";
  if (adr && !adrShippingName) throw bad("ADR goods need the proper shipping name, as the ADR transport document gives it");
  if (adr && !/^(-|[A-E](\/[A-E])?)$/.test(adrTunnelCode)) throw bad("ADR goods need the tunnel restriction code, like D/E (or - for none)");
  if (adr && !adrQuantity) throw bad("ADR goods need the quantity, like 4 drums, 800 l");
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
export function cleanFields(f: ConsignmentFields): ConsignmentFields {
  if (typeof f.pickupDate !== "string" || !isRealYmd(f.pickupDate)) throw bad("The pick-up date must be a date like 2026-12-31");
  const pickupTime = f.pickupTime === null || f.pickupTime === undefined || f.pickupTime === "" ? null : String(f.pickupTime).trim();
  if (pickupTime !== null && !HHMM.test(pickupTime)) throw bad("The pick-up time must be a time like 14:30");
  const serviceLevel = f.serviceLevel === null || f.serviceLevel === undefined ? null : f.serviceLevel;
  if (serviceLevel !== null && !SERVICE_LEVEL_CODES.includes(serviceLevel)) throw bad("Unknown service level");
  const quoteNumber = f.quoteNumber ? text(f.quoteNumber, "The quote number", 50) || null : null;
  const price = cleanPrice(f.price, true);
  if (price.source === "TARIFF" && !serviceLevel) throw bad("Pricing from the tariff needs a service level");
  if (price.source === "QUOTE" && !quoteNumber) throw bad("Pricing from a quote needs the quote number");
  const load = cleanLoad(f.load);
  const delivery = cleanStop(f.delivery, "delivery");
  // A B2C delivery is always announced (avizace) to the consignee.
  if (load.b2c) delivery.avizaceRequired = true;
  const scope = f.scope === undefined || f.scope === null ? "FTL" : f.scope;
  if (scope !== "FTL" && scope !== "LTL") throw bad("The scope must be FTL or LTL");
  const ltl = scope === "LTL";
  // Dangerous goods go FTL only in the pilot (Owl Council 3, D28): a groupage run, our hub and the partners are not set up for ADR.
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

/** A Pick-up PIN as typed for printing: digits only, 4 to 8; null when none. Never stored. */
export function cleanPin(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  const pin = typeof v === "string" ? v.trim() : "";
  if (!/^\d{4,8}$/.test(pin)) throw bad("The Pick-up PIN must be 4 to 8 digits");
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
}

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
      return c.tripId && c.orderSentAt ? null : "Send the transport order first";
    case "pickedUp":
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
}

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
}

/** A stored consignment's promise as promiseMove reads it. */
export const promiseStateOf = (c: {
  scope: ConsignmentScope;
  promisedDate: string | null;
  promisedTime?: string | null;
  firstPromisedDate?: string | null;
  firstPromisedTime?: string | null;
  promiseChanges?: PromiseChange[] | null;
}): PromiseState => ({
  scope: c.scope,
  promisedDate: c.promisedDate,
  promisedTime: c.promisedTime ?? null,
  firstPromisedDate: c.firstPromisedDate ?? null,
  firstPromisedTime: c.firstPromisedTime ?? null,
  promiseChanges: c.promiseChanges ?? [],
});

/**
 * What a new promise does to the kept ones: the first final promise (FTL always; LTL once the gate-in
 * made it final) is kept as the first; a later move is recorded with its reason - required - and
 * the customer is to be told. An estimate (LTL before the gate-in) keeps nothing. `{}` = nothing to write.
 */
export function promiseMove(
  c: PromiseState,
  next: { date: string | null; time: string | null; final: boolean },
  reason: string | null | undefined,
  by: string,
  at: Date,
): Partial<Pick<PromiseState, "firstPromisedDate" | "firstPromisedTime" | "promiseChanges">> {
  if (!next.final || !next.date) return {};
  if (!c.firstPromisedDate) return { firstPromisedDate: next.date, firstPromisedTime: next.time };
  if (next.date === c.promisedDate && next.time === c.promisedTime) return {};
  const why = typeof reason === "string" ? reason.trim() : "";
  if (why.length < 3) throw bad(PROMISE_REASON_NEEDED);
  const change: PromiseChange = { at: at.toISOString(), by, from: c.promisedDate, fromTime: c.promisedTime, to: next.date, toTime: next.time, reason: why.slice(0, MAX_REASON), toldAt: null, toldBy: null };
  return { promiseChanges: [...c.promiseChanges, change] };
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
}

export const CONDITIONS_NOT_ACCEPTED = "Accept our carrier conditions to confirm the order";

/**
 * What a Confirm must give (D27): the truck's plate, the driver's name and phone (the trailer's
 * plate when there is one), and - once we have our own conditions - their acceptance.
 */
export function cleanConfirmDetails(input: { tractorPlate?: unknown; trailerPlate?: unknown; driverName?: unknown; driverPhone?: unknown; acceptConditions?: unknown }, conditionsVersion: number): ConfirmDetails {
  const tractorPlate = normalisePlate(input.tractorPlate);
  if (!tractorPlate) throw bad("Give the truck's registration plate");
  const trailerPlate = normalisePlate(input.trailerPlate);
  const driverName = typeof input.driverName === "string" ? input.driverName.trim() : "";
  if (driverName.length < 2 || driverName.length > 100) throw bad("Give the driver's name");
  const driverPhone = typeof input.driverPhone === "string" ? input.driverPhone.trim() : "";
  if (!/^\+?[0-9 ()/-]{6,40}$/.test(driverPhone)) throw bad("Give the driver's phone, e.g. +420 777 123 456");
  const czech = czechPhoneProblem(driverPhone);
  if (czech) throw bad(`Driver phone: ${czech}`);
  if (conditionsVersion > 0 && input.acceptConditions !== true) throw bad(CONDITIONS_NOT_ACCEPTED);
  return { tractorPlate, trailerPlate, driverName, driverPhone, conditionsVersion };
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
  delivery: "unloading place",
  load: "load",
  serviceLevel: "service level",
  promisedDate: "unload-by day",
  promisedTime: "unload-by hour",
  vehicleTypeCode: "vehicle",
};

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

/** Days after the delivery when a missing POD needs attention. */
export const POD_OVERDUE_DAYS = 2;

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
  if (!c.readyToBillAt) reasons.push(...(c.findings ?? []).map((f) => `Priced on a fallback: ${f}`));
  const day: RoadDay = { today, nextWorkingDay: nextWorkingDay(today, holidays), minutes: businessMinutes(now) };
  // Today and up to the next working day (a Friday: through Monday); a day already gone says so (User Council T6).
  const pickup = pickupWhen(c.pickupDate, day);
  const when = pickup === "passed" ? "date passed" : pickup === "today" ? "today" : `on ${weekdayDate(c.pickupDate)}`;
  if (c.status === "BOOKED" && pickup) reasons.push(`Pick-up ${when} and no trip`);
  if (c.status === "PLANNED" && pickup) reasons.push(`Pick-up ${when} and the transport order is not sent`);
  if (c.tripRejectedAt && !c.confirmedAt) reasons.push("The haulier rejected the transport order");
  if (c.orderChanges && BEFORE_PICKUP.includes(c.status)) reasons.push(sendAgainText(c.orderChanges));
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
    const by = noShowFrom(c.pickupWindowTo, c.pickupTime);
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
  if (c.deliveredAt && !c.podReceivedAt && now.getTime() - c.deliveredAt.getTime() > POD_OVERDUE_DAYS * 86_400_000) {
    reasons.push(`POD missing for more than ${POD_OVERDUE_DAYS} days`);
  }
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
}

/** The check of a POD as given: clean, or with remarks - what they are about and what the POD says. */
export function cleanPodCheck(input: unknown): PodCheckValues {
  const p = (input && typeof input === "object" ? input : {}) as Partial<PodCheckInput>;
  if (p.condition === "CLEAN") return { condition: "CLEAN", remarkKind: null, remarks: "" };
  if (p.condition !== "REMARKS") throw bad("Say how the POD came back: clean, or with remarks");
  if (!REMARK_KINDS.includes(p.remarkKind as PodRemarkKind)) throw bad("Say what the remarks are about: damage, shortage or other");
  const remarks = typeof p.remarks === "string" ? p.remarks.trim() : "";
  if (remarks.length < MIN_REMARKS || remarks.length > MAX_POD_REMARKS) throw bad(`Write what the POD says (${MIN_REMARKS} to ${MAX_POD_REMARKS} characters)`);
  return { condition: "REMARKS", remarkKind: p.remarkKind as PodRemarkKind, remarks };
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
