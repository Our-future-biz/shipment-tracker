import { APIError } from "encore.dev/api";
import { isRealYmd } from "../../../lib/businessDate";
import { weekdayDate } from "../../../lib/roadWork";
import { isUuid } from "../../../lib/uuid";
import type { TariffSurcharge, TariffScope, WaitingFreeTime } from "../interfaces/interfaces";
import type {
  AvizaceChannel,
  AvizaceRecord,
  AvizaceTemplate,
  DeliveryException,
  ExceptionCause,
  ExceptionDecision,
  ExceptionKind,
  FailedNextStep,
  FailedNextStepKind,
  FailedReason,
} from "../interfaces/avizace.interfaces";
import type { TruckingConsignmentRecord } from "../schemas/truckingConsignment.schema";
import type { TruckingExceptionRecord } from "../schemas/avizace.schema";
import { cleanReason } from "./consignmentRules";
import { formatDate, formatNumber } from "./docFormat";
import { roundToStep } from "./rateEngine";
import { isManager } from "./roles";
import { SECOND_MANAGER_ABOVE_CZK } from "./managersLimits";

// Phase 6 part A rules: when a delivery needs an avizace and the text prepared for it, what a
// recorded avizace and a delivery exception must look like, what a decision needs, the waiting
// charge from the tariff and when a POD is missing. Pure: no database, no Encore runtime besides
// the error type.

const bad = (message: string) => APIError.invalidArgument(message);
const MAX_TEXT = 200;
const MAX_NOTE = 2000;

const text = (v: unknown, what: string, max: number): string => {
  if (v !== undefined && v !== null && typeof v !== "string") throw bad(`${what} must be text`);
  const s = typeof v === "string" ? v.trim() : "";
  if (s.length > max) throw bad(`${what} can be at most ${max} characters long`);
  return s;
};

const isoOrNull = (v: unknown, what: string): string | null => {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v !== "string" || Number.isNaN(Date.parse(v))) throw bad(`${what} must be a date and time`);
  return new Date(v).toISOString();
};

// ---- avizace -----------------------------------------------------------------------------------

/** A B2C delivery, or a delivery stop marked so, is announced to the consignee before it goes; goods going back to their sender are not. */
export const avizaceNeeded = (c: Pick<TruckingConsignmentRecord, "delivery" | "load"> & Partial<Pick<TruckingConsignmentRecord, "returned">>): boolean => !c.returned && (c.delivery.avizaceRequired || c.load.b2c);

/** Still to be done: needed, none recorded, the consignment live and not delivered yet. */
export const avizacePending = (c: Pick<TruckingConsignmentRecord, "delivery" | "load" | "avizace" | "cancelledAt" | "deliveredAt"> & Partial<Pick<TruckingConsignmentRecord, "returned">>): boolean =>
  avizaceNeeded(c) && !c.avizace && !c.cancelledAt && !c.deliveredAt;

export const AVIZACE_CHANNELS: readonly AvizaceChannel[] = ["PHONE", "EMAIL", "SMS", "OTHER"];

/** The channel as the history and the job's timeline say it: "given by phone", "By e-mail". */
export const AVIZACE_CHANNEL_WORD: Readonly<Record<AvizaceChannel, string>> = { PHONE: "phone", EMAIL: "e-mail", SMS: "SMS", OTHER: "another way" };

export interface AvizaceInput {
  channel: AvizaceChannel;
  contact: string;
  agreedFrom: string | null;
  agreedTo: string | null;
  note: string;
}

/** A recorded avizace as stored: the channel, who was told, the window agreed (if any) and a note. */
export function cleanAvizace(input: AvizaceInput, at: Date, by: string): AvizaceRecord {
  if (!AVIZACE_CHANNELS.includes(input?.channel)) throw bad("The channel must be PHONE, EMAIL, SMS or OTHER");
  const contact = text(input.contact, "The contact", MAX_TEXT);
  if (!contact) throw bad("Say who was told (the contact)");
  const agreedFrom = isoOrNull(input.agreedFrom, "The agreed window start");
  const agreedTo = isoOrNull(input.agreedTo, "The agreed window end");
  if (agreedFrom && agreedTo && agreedFrom > agreedTo) throw bad("The agreed window ends before it starts");
  return { at: at.toISOString(), by, channel: input.channel, contact, agreedFrom, agreedTo, note: text(input.note, "The note", MAX_NOTE) };
}

const pragueTime = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Prague", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));

/**
 * The avizace text to copy, in Czech and English: the consignee and address, the day and window
 * (the stop's window, else the promised date), the consignment ref, pieces / pallets / kg and the
 * tail lift / B2C notes. Never the Pick-up PIN (it is not stored, and is not for the consignee).
 */
export function avizaceTemplate(c: Pick<TruckingConsignmentRecord, "ref" | "delivery" | "load" | "promisedDate">): AvizaceTemplate {
  const d = c.delivery;
  const l = c.load;
  const address = [d.street, `${d.postcode} ${d.city}`.trim()].filter(Boolean).join(", ");
  const day = d.windowFrom ?? d.windowTo ?? c.promisedDate;
  // A "Delivery by" time is kept as the window's end alone: said "by 14:00", as the transport order prints it (truckingDocs windowText).
  const window = (lang: "cs" | "en") =>
    d.windowFrom && d.windowTo
      ? `${pragueTime(d.windowFrom)}–${pragueTime(d.windowTo)}`
      : d.windowFrom
        ? `${pragueTime(d.windowFrom)}`
        : d.windowTo
          ? `${lang === "cs" ? "do" : "by"} ${pragueTime(d.windowTo)}`
          : "";
  const when = (lang: "cs" | "en") => {
    if (!day) return lang === "cs" ? "bude upřesněn" : "to be agreed";
    const date = formatDate(day, lang);
    return window(lang) ? `${date}, ${window(lang)}` : date;
  };
  const goods = (lang: "cs" | "en") =>
    lang === "cs"
      ? `${formatNumber(l.pieces, "cs", 0)} ks, ${formatNumber(l.palletPlaces, "cs")} pal. míst, ${formatNumber(l.weightKg, "cs", 1)} kg`
      : `${formatNumber(l.pieces, "en", 0)} colli, ${formatNumber(l.palletPlaces, "en")} pallet places, ${formatNumber(l.weightKg, "en", 1)} kg`;
  const cs = [
    "Dobrý den,",
    "",
    `oznamujeme doručení zásilky ${c.ref} pro ${d.name}, ${address}.`,
    `Termín doručení: ${when("cs")}.`,
    `Zboží: ${goods("cs")}.`,
    ...(l.tailLift ? ["Vykládka hydraulickým čelem."] : []),
    ...(l.b2c ? ["Doručení na soukromou adresu: prosíme, buďte v uvedeném termínu přítomni."] : []),
    "",
    "Prosíme o potvrzení termínu. Děkujeme.",
  ].join("\n");
  const en = [
    "Hello,",
    "",
    `we would like to announce the delivery of consignment ${c.ref} to ${d.name}, ${address}.`,
    `Delivery: ${when("en")}.`,
    `Goods: ${goods("en")}.`,
    ...(l.tailLift ? ["Unloading with a tail lift."] : []),
    ...(l.b2c ? ["Delivery to a private address: please be there at the time given."] : []),
    "",
    "Please confirm the date. Thank you.",
  ].join("\n");
  return { cs, en, subject: `Avizace doručení / Delivery notice ${c.ref}`, to: d.contactPhone };
}

/** The warning a delivery run / FTL trip shows while one of its deliveries needs a delivery notice not recorded (never blocks). */
export function avizaceWarnings(consignments: Pick<TruckingConsignmentRecord, "ref" | "delivery" | "load" | "avizace" | "cancelledAt" | "deliveredAt">[]): string[] {
  return consignments.filter(avizacePending).map((c) => `${c.ref}: delivery notice needed and not recorded yet`);
}

// ---- POD missing ---------------------------------------------------------------------------------

// The rule lives in consignmentRules, where Needs attention uses it too (one rule for the chip, the KPI and Needs attention).
export { POD_MISSING_WORKING_DAYS } from "./managersLimits";
export { podMissing } from "./consignmentRules";

// ---- delivery exceptions -------------------------------------------------------------------------

export const EXCEPTION_KINDS: readonly ExceptionKind[] = ["FAILED_DELIVERY", "DAMAGE", "SHORTAGE", "OVERAGE", "WAITING_TIME", "REDELIVERY", "NO_SHOW", "OTHER"];
export const FAILED_REASONS: readonly FailedReason[] = ["CLOSED", "ABSENT", "REFUSED", "WRONG_ADDRESS", "REFUSED_DAMAGED", "NO_AVIZACE", "OTHER"];
export const EXCEPTION_CAUSES: readonly ExceptionCause[] = ["CUSTOMER", "HAULIER", "US", "UNKNOWN"];
export const DECISIONS: readonly ExceptionDecision[] = ["CHARGE_CUSTOMER", "CLAIM_HAULIER", "ABSORB"];

export const EXCEPTION_LABEL: Record<ExceptionKind, string> = {
  FAILED_DELIVERY: "Failed delivery",
  DAMAGE: "Damage",
  SHORTAGE: "Shortage",
  OVERAGE: "Overage",
  WAITING_TIME: "Waiting time",
  REDELIVERY: "Redelivery",
  NO_SHOW: "Haulier did not come",
  OTHER: "Other",
};

export interface ExceptionInput {
  kind: ExceptionKind;
  failedReason: FailedReason | null;
  cause: ExceptionCause | null;
  description: string;
  pieces: number | null;
  waitingMinutes: number | null;
  amount: number | null;
  currency: "CZK" | "EUR" | null;
  legId: string | null;
  /** A no-show: the trip of the haulier that did not come, when more than one was ordered for it (Test Council S9-04) */
  tripId?: string | null;
}

/** No haulier was ever ordered to come for the consignment. */
export const NO_SHOW_NOBODY = "No haulier was ordered to come for this consignment: a no-show needs a transport order that was sent";
/** The goods are loaded and no haulier was taken off before. */
export const NO_SHOW_CAME = "The goods are picked up: the haulier came";
/** Every haulier ordered for it has its no-show already. */
export const NO_SHOW_RECORDED = "The haulier that did not come is already recorded for this consignment";

/** "Say which haulier did not come: A (LCZ…01, taken off) or B (LCZ…02)". */
export const noShowChoiceNeeded = (trips: { ref: string; haulierName: string; live: boolean }[]): string =>
  `Say which haulier did not come: ${trips.map((t) => `${t.haulierName} (${t.ref}${t.live ? "" : ", taken off"})`).join(" or ")}`;

const wholeOrNull = (v: unknown, what: string, min: number): number | null => {
  if (v === null || v === undefined) return null;
  if (!Number.isInteger(v) || (v as number) < min) throw bad(`${what} must be a whole number of at least ${min}`);
  return v as number;
};

/** An amount: null, or a number of at least 0 rounded to cents. */
export function cleanAmount(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v >= 1e10) throw bad("The amount must be a number, 0 or more");
  return roundToStep(v, 0.01);
}

export const cleanCurrency = (v: unknown): "CZK" | "EUR" => {
  if (v === null || v === undefined || v === "") return "CZK";
  if (v !== "CZK" && v !== "EUR") throw bad("The currency must be CZK or EUR");
  return v;
};

/** A new exception as stored; throws invalid_argument with what is missing. */
export function cleanException(input: ExceptionInput) {
  const kind = input?.kind;
  if (!EXCEPTION_KINDS.includes(kind)) throw bad(`The kind must be one of ${EXCEPTION_KINDS.join(", ")}`);
  let failedReason: FailedReason | null = null;
  if (kind === "FAILED_DELIVERY") {
    if (!FAILED_REASONS.includes(input.failedReason as FailedReason)) throw bad("A failed delivery needs the reason");
    failedReason = input.failedReason;
  }
  // A no-show is the haulier's by what it is (M4 · H10): it counts on its scorecard.
  const cause = kind === "NO_SHOW" ? "HAULIER" : (input.cause ?? "UNKNOWN");
  if (!EXCEPTION_CAUSES.includes(cause)) throw bad("The cause must be CUSTOMER, HAULIER, US or UNKNOWN");
  const description = text(input.description, "The description", MAX_NOTE);
  if (!description && (kind === "OTHER" || failedReason === "OTHER")) throw bad("Describe what happened");
  const pieces = wholeOrNull(input.pieces, "Colli", 1);
  if ((kind === "DAMAGE" || kind === "SHORTAGE" || kind === "OVERAGE") && pieces === null) throw bad(`Give the colli ${kind === "DAMAGE" ? "damaged" : kind === "SHORTAGE" ? "missing" : "over"}`);
  const waitingMinutes = kind === "WAITING_TIME" ? wholeOrNull(input.waitingMinutes, "The waiting minutes", 1) : null;
  if (kind === "WAITING_TIME" && waitingMinutes === null) throw bad("Give how many minutes the truck waited");
  if (input.legId !== null && input.legId !== undefined && (typeof input.legId !== "string" || !isUuid(input.legId))) throw bad("Unknown leg");
  return {
    kind,
    failedReason,
    cause,
    description,
    pieces,
    waitingMinutes,
    amount: cleanAmount(input.amount),
    currency: cleanCurrency(input.currency),
    legId: input.legId ?? null,
  };
}

export interface DecisionInput {
  decision: ExceptionDecision;
  cause: ExceptionCause | null;
  amount: number | null;
  currency: "CZK" | "EUR" | null;
  reason: string;
  /** What we pay the haulier on top of its price, in the trip's currency (Owl Council 3, R8); null / 0 = nothing */
  haulierExtra?: number | null;
}

/** The exceptions we may pay the haulier extra for: its truck waited, came again, or something else it did for us. */
export const EXTRA_KINDS: readonly ExceptionKind[] = ["WAITING_TIME", "REDELIVERY", "FAILED_DELIVERY", "OTHER"];

/**
 * A decision as stored. Charging the customer or claiming from the haulier needs an amount above 0
 * and a manager; so does absorbing an amount above 0. Throws invalid_argument / permission_denied.
 */
export function cleanDecision(input: DecisionInput, current: { amount: number | null; currency: "CZK" | "EUR"; cause: ExceptionCause }, manager: boolean) {
  const decision = input?.decision;
  if (!DECISIONS.includes(decision)) throw bad("The decision must be CHARGE_CUSTOMER, CLAIM_HAULIER or ABSORB");
  const cause = input.cause ?? current.cause;
  if (!EXCEPTION_CAUSES.includes(cause)) throw bad("The cause must be CUSTOMER, HAULIER, US or UNKNOWN");
  const amount = cleanAmount(input.amount) ?? current.amount;
  const currency = input.currency ? cleanCurrency(input.currency) : current.currency;
  if ((decision === "CHARGE_CUSTOMER" || decision === "CLAIM_HAULIER") && !(amount && amount > 0)) throw bad("Give the amount (above 0)");
  // An exception already carrying an amount (a tariff's waiting charge) is a cost: absorbing it, even sent as 0, is a manager's.
  if (!manager && (decision !== "ABSORB" || (amount ?? 0) > 0 || (current.amount ?? 0) > 0)) {
    throw APIError.permissionDenied("Only a manager can charge the customer, claim from the haulier or absorb a cost");
  }
  const haulierExtra = cleanAmount(input.haulierExtra ?? null);
  if (haulierExtra && haulierExtra > 0) {
    if (!manager) throw APIError.permissionDenied("Only a manager can pay the haulier extra");
    if (decision === "CLAIM_HAULIER") throw bad("A claim against the haulier and paying it extra do not go together");
  }
  return { decision, cause, amount, currency, reason: cleanReason(input.reason, "a reason for the decision"), haulierExtra: haulierExtra && haulierExtra > 0 ? haulierExtra : null };
}

export type CleanDecision = ReturnType<typeof cleanDecision>;

/** What one manager decided and a second one still has to confirm. */
export interface ExceptionProposal {
  at: string;
  by: string;
  byUserId: string;
  text: string;
  reason: string;
  /** The decision as it is to be made, or the haulier's extra as it is to be */
  decision?: CleanDecision;
  extra?: number;
}

/**
 * Above how many CZK a cost this person absorbs, or an extra they pay a haulier, waits for a second manager; null when
 * their decision is booked at once: a superadmin's, so a company with a single manager is not stuck.
 */
export const secondManagerAboveCzk = (role: string): number | null => (role === "superadmin" ? null : SECOND_MANAGER_ABOVE_CZK);

/** Whether an amount is above the limit; an EUR amount with no ČNB rate to tell by is. */
export const aboveSecondLimit = (amount: number, currency: "CZK" | "EUR", eurRate: number | null): boolean =>
  amount > 0 && (currency === "CZK" ? amount > SECOND_MANAGER_ABOVE_CZK : eurRate === null || amount * eurRate > SECOND_MANAGER_ABOVE_CZK);

/** Why this person may not confirm what was decided, or null: a manager, and another than who decided it. A superadmin may, so a company with a single manager is not stuck. */
export function proposalRefusal(role: string, userId: string, proposal: Pick<ExceptionProposal, "byUserId">): string | null {
  if (!isManager(role)) return "Only a manager confirms it";
  return role !== "superadmin" && userId === proposal.byUserId ? `You decided it yourself: above ${SECOND_MANAGER_ABOVE_CZK.toLocaleString("en-GB")} CZK another manager confirms it` : null;
}

/** A failed delivery's reason as the Trucking pages show it (apps/web/src/app/trucking/_lib/exceptions.ts). */
export const FAILED_REASON_LABEL: Record<FailedReason, string> = {
  CLOSED: "Closed",
  ABSENT: "Nobody there",
  REFUSED: "Refused",
  WRONG_ADDRESS: "Wrong address",
  REFUSED_DAMAGED: "Refused — damaged",
  NO_AVIZACE: "No delivery notice",
  OTHER: "Other",
};

/** The waiting text of a charge line: "Waiting time 45 min". */
export const exceptionLineText = (e: Pick<TruckingExceptionRecord, "kind" | "waitingMinutes" | "description">): string => {
  if (e.kind === "WAITING_TIME" && e.waitingMinutes) return `Waiting time ${e.waitingMinutes} min`;
  return e.kind === "OTHER" && e.description ? e.description.slice(0, 200) : EXCEPTION_LABEL[e.kind];
};

/**
 * What waiting costs by a tariff's WAITING_TIME surcharge: per started 15 minutes after the free
 * time (LTL 30, FTL 120 minutes by default). PER_HOUR = the hourly price a quarter at a time;
 * FLAT = the price per started 15 minutes. The surcharge's minimum applies once anything is
 * charged; rounded to the tariff's money step. Null when the tariff has no such surcharge (or a
 * calc that cannot price time): the amount must then be typed.
 */
export function waitingCharge(surcharge: TariffSurcharge | null, minutes: number, freeMinutes: number, moneyStep: number): number | null {
  if (!surcharge || (surcharge.calc !== "PER_HOUR" && surcharge.calc !== "FLAT")) return null;
  const quarters = Math.ceil(Math.max(0, minutes - freeMinutes) / 15);
  if (!quarters) return 0;
  const raw = surcharge.calc === "PER_HOUR" ? (quarters * surcharge.value) / 4 : quarters * surcharge.value;
  return roundToStep(Math.max(raw, surcharge.min ?? 0), moneyStep);
}

/** The free waiting time of a consignment's scope. */
export const freeMinutesFor = (scope: TariffScope, free: WaitingFreeTime): number => (scope === "LTL" ? free.ltlMinutes : free.ftlMinutes);

export const NOTHING_TO_CLAIM = "Nothing to claim against: the consignment has no trip or partner delivery";
export const NO_SHOW_UNKNOWN = "This record does not say which haulier did not come: raise the claim against it by hand in the job's Claims tab (Claim on costs)";

/**
 * Whether a no-show can be claimed in Trucking, and why not (Test Council S9-01). A no-show keeps the trip and
 * the haulier that did not come; a claim on it goes against that trip only - never against the consignment's trip
 * of today, which after a swap is the replacement's, whose invoice the claim would hold and whose price it would
 * be taken off. Once that trip is cancelled (the haulier was swapped) the haulier that did not come sends no
 * invoice a claim could be taken off, so Trucking cannot collect it: the claim is raised by hand in the job's
 * claims file, against that haulier. `trip`: the trip the no-show recorded, null when it recorded none.
 */
export function noShowClaimRefusal(e: { haulierCustomerId?: string | null }, trip: { ref: string; haulierName: string; haulierCustomerId: string; cancelledAt: Date | null } | null): string | null {
  if (!trip || (e.haulierCustomerId && e.haulierCustomerId !== trip.haulierCustomerId)) return NO_SHOW_UNKNOWN;
  if (trip.cancelledAt) {
    return `${trip.haulierName} did not come and its trip ${trip.ref} is cancelled: it sends no invoice a claim could be taken off. Raise the claim against ${trip.haulierName} by hand in the job's Claims tab (Claim on costs), and choose another decision here`;
  }
  return null;
}

/** An exception as the API shows it. */
export const exceptionItem = (e: TruckingExceptionRecord): DeliveryException => ({
  id: e.id,
  consignmentId: e.consignmentId,
  legId: e.legId,
  kind: e.kind,
  failedReason: e.failedReason,
  cause: e.cause,
  decision: e.decision,
  amount: e.amount,
  currency: e.currency,
  description: e.description,
  pieces: e.pieces,
  waitingMinutes: e.waitingMinutes,
  warehouseExceptionId: e.warehouseExceptionId,
  tripId: e.tripId ?? null,
  haulierCustomerId: e.haulierCustomerId ?? null,
  createdAt: e.createdAt.toISOString(),
  createdBy: e.createdBy,
  decidedAt: e.decidedAt ? e.decidedAt.toISOString() : null,
  decidedBy: e.decidedBy,
  closedAt: e.closedAt ? e.closedAt.toISOString() : null,
  photos: e.photos,
  haulierExtra: e.haulierExtra !== null && e.haulierExtra !== undefined ? { amount: e.haulierExtra, currency: e.haulierExtraCurrency ?? "CZK" } : null,
  jobClaim: e.jobClaimId ? { id: e.jobClaimId, opened: e.jobClaimOpened ?? false } : null,
  proposal: e.proposal ? { at: e.proposal.at, by: e.proposal.by, byUserId: e.proposal.byUserId, text: e.proposal.text, reason: e.proposal.reason } : null,
  nextStep: e.nextStep ?? null,
});

// ---- what next after a failed delivery (Owl Council 4, step 8; Council Outlay 16, D31) -----------

const NEXT_STEPS: readonly FailedNextStepKind[] = ["REDELIVER", "RETURN", "STORE"];
const MAX_NEXT_NOTE = 500;

/** The next step as sent: a redelivery needs its day, the way back its reason. */
export function cleanNextStep(raw: { step?: unknown; day?: unknown; note?: unknown }, today: string): { step: FailedNextStepKind; day: string | null; note: string } {
  const step = raw.step as FailedNextStepKind;
  if (!NEXT_STEPS.includes(step)) throw APIError.invalidArgument("Choose what happens next: redeliver, back to the sender or store at our warehouse");
  const note = typeof raw.note === "string" ? raw.note.trim() : "";
  if (note.length > MAX_NEXT_NOTE) throw APIError.invalidArgument(`The note can be at most ${MAX_NEXT_NOTE} characters long`);
  if (step === "RETURN" && note.length < 3) throw APIError.invalidArgument("Say why the goods go back (3 to 500 characters)");
  if (step !== "REDELIVER") return { step, day: null, note };
  if (typeof raw.day !== "string" || !isRealYmd(raw.day)) throw APIError.invalidArgument("Give the day of the redelivery, like 2026-12-31");
  if (raw.day < today) throw APIError.invalidArgument("The redelivery cannot be in the past");
  return { step, day: raw.day, note };
}

/** "redelivery on Mon 23.11." */
export const nextStepText = (n: Pick<FailedNextStep, "step" | "day">): string =>
  n.step === "REDELIVER" ? `redelivery on ${weekdayDate(n.day!)}` : n.step === "RETURN" ? "back to the sender" : "to be stored at our warehouse";
