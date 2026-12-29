// Field rules applied on every shipment write, so they hold no matter which
// entry point performed it (detail page, list, create wizard, quote copy,
// document extraction).

import { addDays } from "../../../lib/businessDate";
import { INVOICED_STATUS } from "./jobNumber";
import { freightKindOf } from "./trackingEvents";

export const EXPORT_DEFAULT_BOL_TYPE = "OBL";
export const DEFAULT_CREDIT_CHECK = "Red";
export const APPROVED_CREDIT_CHECK = "Green";
export const DEFAULT_VGM = "Pending (Red)";
export const DEFAULT_BOOKING_CONFIRMATION = "Pending";
export const DEFAULT_INVOICING_STATUS = "Not Invoiced";
// The Compliance card of a new shipment (Martin, 2026-11-10): nothing sent, checked or insured yet.
export const DEFAULT_SHIPPING_INSTRUCTIONS = "Not Queried";
export const DEFAULT_INSURANCE = "No";
export const DEFAULT_AMS = "Not Applicable";
export const DEFAULT_ISF = "Not Applicable";
export const DEFAULT_BOL_DRAFT = "Not Processed";

const isBlank = (v: string | null | undefined): boolean => !(v ?? "").trim();
const eq = (v: string | null | undefined, expected: string): boolean =>
  (v ?? "").trim().toLowerCase() === expected.toLowerCase();

type JobModeFields = { freightMode?: string | null; tradeDirection?: string | null; department?: string | null };

/** A job by air or by road, by the rule of lib/trackingEvents freightKindOf (a Trucking job is road). */
const byAirOrRoad = (job: JobModeFields): boolean => {
  const kind = freightKindOf({ freightMode: job.freightMode ?? "", tradeDirection: job.tradeDirection ?? "", department: job.department });
  return kind === "air" || kind === "road";
};

// Export shipments start with an OBL on both bills of lading. Only a blank field
// is filled, so a type someone picked is never overwritten — the default is a
// starting point, not an enforced value. Not on an air or road job: an air waybill
// or a CMR is no original bill of lading (mock test run: a new air export started
// with HAWB Type and MAWB Type "OBL"). `mode` is the job's Freight Mode and Department.
export function exportBolDefaults(
  tradeDirection: string | null | undefined,
  current: { houseBolType?: string | null; masterBolType?: string | null },
  mode: { freightMode?: string | null; department?: string | null } = {},
): { houseBolType?: string; masterBolType?: string } {
  if (!eq(tradeDirection, "Export") || byAirOrRoad({ ...mode, tradeDirection })) return {};
  const defaults: { houseBolType?: string; masterBolType?: string } = {};
  if (isBlank(current.houseBolType)) defaults.houseBolType = EXPORT_DEFAULT_BOL_TYPE;
  if (isBlank(current.masterBolType)) defaults.masterBolType = EXPORT_DEFAULT_BOL_TYPE;
  return defaults;
}

/** The same for a shipment on a master job, whose Master BoL Type is the master job's: the House B/L's alone. */
export function exportHouseBolDefault(...args: Parameters<typeof exportBolDefaults>): { houseBolType?: string } {
  const { houseBolType } = exportBolDefaults(...args);
  return houseBolType ? { houseBolType } : {};
}

// The states a shipment starts in: nothing is approved or confirmed yet. Only
// blank fields are seeded, so these never overwrite a state someone set.
// The VGM is not seeded on an air job (step 3 review M1, owner's answer Q8): it is a SOLAS rule for
// containers, and a "Pending (Red)" would show air jobs a VGM that is never due. Switched to sea, a
// job with no VGM gets it then. A VGM an air job already holds is left as it is. Nor on a road job
// (user council T9): a Trucking job (Domestic, Road Department) or one whose Freight Mode says road,
// by the rule of lib/trackingEvents freightKindOf - a truck has no container to weigh for a ship.
export interface StartingStates {
  creditCheck?: string;
  vgm?: string;
  bookingConfirmation?: string;
  invoicingStatus?: string;
  shippingInstructions?: string;
  insurance?: string;
  ams?: string;
  isf?: string;
  bolDraft?: string;
}

/** Whether a job of this mode is weighed for a ship: not one by air or by road. */
const takesVgm = (job: JobModeFields): boolean => !byAirOrRoad(job);

export function startingStateDefaults(current: {
  freightMode?: string | null;
  tradeDirection?: string | null;
  department?: string | null;
  creditCheck?: string | null;
  vgm?: string | null;
  bookingConfirmation?: string | null;
  invoicingStatus?: string | null;
  shippingInstructions?: string | null;
  insurance?: string | null;
  ams?: string | null;
  isf?: string | null;
  bolDraft?: string | null;
}): StartingStates {
  const defaults: StartingStates = {};
  if (isBlank(current.creditCheck)) defaults.creditCheck = DEFAULT_CREDIT_CHECK;
  if (isBlank(current.vgm) && takesVgm(current)) defaults.vgm = DEFAULT_VGM;
  if (isBlank(current.bookingConfirmation)) defaults.bookingConfirmation = DEFAULT_BOOKING_CONFIRMATION;
  if (isBlank(current.invoicingStatus)) defaults.invoicingStatus = DEFAULT_INVOICING_STATUS;
  if (isBlank(current.shippingInstructions)) defaults.shippingInstructions = DEFAULT_SHIPPING_INSTRUCTIONS;
  if (isBlank(current.insurance)) defaults.insurance = DEFAULT_INSURANCE;
  if (isBlank(current.ams)) defaults.ams = DEFAULT_AMS;
  if (isBlank(current.isf)) defaults.isf = DEFAULT_ISF;
  if (isBlank(current.bolDraft)) defaults.bolDraft = DEFAULT_BOL_DRAFT;
  return defaults;
}

// The CFS defaults to the HUB: a shipment with a HUB but no CFS takes the HUB as its CFS.
// Only a blank CFS is filled, so a CFS someone picked is never overwritten.
export function cfsDefault(hub: string | null | undefined, cfs: string | null | undefined): { cfs?: string } {
  return !isBlank(hub) && isBlank(cfs) ? { cfs: (hub ?? "").trim() } : {};
}

/**
 * The CFS of a write that changes the HUB and says nothing of the CFS (owner's decision, 24 Dec 2026): one filled in
 * from the HUB - it reads the same - follows it; another one, picked by a person, stays.
 */
export function cfsFollowingHub(before: { hub?: string | null; cfs?: string | null }, write: { hub?: string | null; cfs?: string | null }): { cfs?: string } {
  if (write.hub === undefined || write.cfs !== undefined || isBlank(before.cfs) || !eq(before.cfs, (before.hub ?? "").trim())) return {};
  return { cfs: (write.hub ?? "").trim() };
}

// An ATD or ATA is a day that was, as on the Tracking tab (lib/trackingEvents recordRefusal): tomorrow at the latest,
// for a port already in it (owner's decision, 24 Dec 2026). A day of further on moves the job's progress and its tax date.
const ACTUAL_DAYS = { actualDeparture: "ATD", actualArrival: "ATA" } as const;

/** Why this write of an ATD / ATA is refused, or null. One sent back as it is stored is no change. `today`: in Prague. */
export function actualDayRefusal(data: Record<string, unknown>, stored: Record<string, unknown>, today: string): string | null {
  for (const [key, label] of Object.entries(ACTUAL_DAYS)) {
    const day = data[key];
    if (typeof day === "string" && day > addDays(today, 1) && day !== stored[key]) return `${label} can't be later than tomorrow`;
  }
  return null;
}

// True when a write moves the credit check to approved — the moment the
// approval is stamped. Staying on Green does not re-stamp.
export function isCreditApproval(next: string | null | undefined, previous: string | null | undefined): boolean {
  return eq(next, APPROVED_CREDIT_CHECK) && !eq(previous, APPROVED_CREDIT_CHECK);
}

// True when the credit check stands approved.
export const isCreditApproved = (value: string | null | undefined): boolean => eq(value, APPROVED_CREDIT_CHECK);

// Record of a manual action on a shipment — who did it and when. Used for the
// credit-check approval and the house BoL release. Falls back to the timestamp
// alone if the acting user cannot be named.
export function actionStamp(actor: string, at: Date): string {
  const when = at.toLocaleString("cs-CZ", { timeZone: "Europe/Prague" });
  return actor.trim() ? `${actor.trim()} — ${when}` : when;
}

// A cancelled shipment stays in the grid but drops out of every count, deadline and warning.
export const CANCELLED_STATUS = "Cancelled Shipment";

/** Whether a job's status is Cancelled Shipment. */
export const isCancelledStatus = (status: string | null | undefined): boolean => (status ?? "").trim() === CANCELLED_STATUS;

// A cancelled job's cargo and House B/L are not released: nobody ships on it (SHP-2326).
export const CANCELLED_RELEASE = "This shipment is cancelled: nothing is released on it";

// Why a job is cancelled (Council Outlay 11, D22): the write that cancels it says so - by a person
// or by the app. Changing the reason of a job already cancelled, or un-cancelling one, asks nothing
// (the reason stays on record).
export const CANCEL_REASON_REFUSAL = "Say why the shipment is cancelled";

/** Whether a write setting this status cancels a job that was not cancelled. */
export const isCancelling = (statusBefore: string | null | undefined, statusAfter: string | null | undefined): boolean =>
  (statusAfter ?? "").trim() === CANCELLED_STATUS && (statusBefore ?? "").trim() !== CANCELLED_STATUS;

export const CANCEL_REASON_EMPTIED = "The reason can't be left empty while the shipment is cancelled";

/** Whether this write empties the reason of a job that is cancelled and stays so. */
export const emptiesCancelReason = (existing: { status: string; cancelReason: string | null } | undefined, statusAfter: string | null | undefined, reasonSent: unknown): boolean =>
  !!existing?.cancelReason?.trim() && reasonSent === "" && existing.status.trim() === CANCELLED_STATUS && (statusAfter ?? existing.status).trim() === CANCELLED_STATUS;

/** Why this write may not set the status, or null when it may: one that cancels a job that was not cancelled needs a reason in the same write. */
export function cancelReasonRefusal(statusBefore: string | null | undefined, statusAfter: string | null | undefined, reasonSent: unknown): string | null {
  return isCancelling(statusBefore, statusAfter) && !(typeof reasonSent === "string" && reasonSent.trim()) ? CANCEL_REASON_REFUSAL : null;
}

// Shipment statuses carry their direction as a suffix ("Billing [IMP]"). When a shipment's
// Trade Direction flips, a status of the other direction moves to the same step on the new
// side when that side has it (Booking Confirmation Pending, All Done, Billing, Billed),
// otherwise back to Booking Confirmation Pending. Returns the new status, or undefined when
// the status already fits (or has no direction, like "Cancelled Shipment").
const SHARED_STEPS = ["Booking Confirmation Pending", "All Done - Waiting To Be Shipped", "Billing", "Billed"];

const directionTag = (tradeDirection: string | null | undefined) =>
  eq(tradeDirection, "Import") ? "IMP" : eq(tradeDirection, "Export") ? "EXP" : eq(tradeDirection, "Domestic") ? "DOM" : null;

// The status a shipment without one starts on once it has a Trade Direction (a document read into
// a new shipment leaves both blank when it doesn't show the direction); undefined with no direction.
export function startingStatusFor(tradeDirection: string | null | undefined): string | undefined {
  const tag = directionTag(tradeDirection);
  return tag ? `${SHARED_STEPS[0]} [${tag}]` : undefined;
}

export function statusForDirection(status: string | null | undefined, tradeDirection: string | null | undefined): string | undefined {
  const tag = directionTag(tradeDirection);
  if (!tag) return undefined;
  const others = ["IMP", "EXP", "DOM"].filter((t) => t !== tag).join("|");
  const match = (status ?? "").trim().match(new RegExp(`^(.*) \\[(?:${others})\\]$`));
  if (!match) return undefined;
  const step = match[1]!.trim();
  return `${SHARED_STEPS.includes(step) ? step : SHARED_STEPS[0]} [${tag}]`;
}

// The statuses a person sets on a shipment: the web's Shipment Status list (columnConfig DROPDOWN_OPTIONS), every
// step on each side and Cancelled Shipment. Other values stored before (an old "active", Trucking's own) stay while
// they are not changed; the app's own writes are not held to the list.
export const SHIPMENT_STATUSES: readonly string[] = [
  "Booking Confirmation Pending [IMP]",
  "All Done - Waiting To Be Shipped [IMP]",
  "Arrival Notice Sent - Waiting For Instructions [IMP]",
  "Pre-Alert Received - Further Transport To Be Booked [IMP]",
  "Booked For Further Transport [IMP]",
  "Delivery Date Pending From Customer [IMP]",
  "Customs Clearance Pending [IMP]",
  "Billing [IMP]",
  "Billed [IMP]",
  "Booking Confirmation Pending [EXP]",
  "Pick Up Date Pending From Customer [EXP]",
  "All Done - Waiting To Be Shipped [EXP]",
  "Loaded - Customs Clearance In Progress [EXP]",
  "Pre-Alert Sent [EXP]",
  "Billing [EXP]",
  "Billed [EXP]",
  "Booking Confirmation Pending [DOM]",
  "All Done - Waiting To Be Shipped [DOM]",
  "Billing [DOM]",
  "Billed [DOM]",
  CANCELLED_STATUS,
];

/** The Invoicing Statuses (the web's Invoicing Status list). */
export const INVOICING_STATUSES: readonly string[] = [DEFAULT_INVOICING_STATUS, INVOICED_STATUS];

/** The Freight Modes of a shipment and a master job (the web's Freight Mode list); "" is none yet. */
export const FREIGHT_MODES: readonly string[] = ["Air Freight", "Sea Freight", "Sea Break Bulk", "Rail Freight", "Road Freight"];

/**
 * A Freight Mode as stored: one of FREIGHT_MODES, also as a document or a quote words it ("Sea FCL", "SEA", "Air",
 * "Ocean Freight" - read by its first word, as the web's modeWord does); "" for none; null for anything else.
 */
export function freightModeOf(sent: string): string | null {
  const t = sent.trim();
  if (!t) return "";
  const listed = FREIGHT_MODES.find((m) => m.toLowerCase() === t.toLowerCase());
  if (listed) return listed;
  if (/^(sea\s+)?break\s*bulk$/i.test(t)) return "Sea Break Bulk";
  const word = /^(sea|ocean|air|rail|road)\b/i.exec(t)?.[1]?.toLowerCase();
  if (!word) return null;
  return word === "ocean" || word === "sea" ? "Sea Freight" : `${word[0]!.toUpperCase()}${word.slice(1)} Freight`;
}

/** The Trade Directions and the Service Names (the web's lists). */
export const TRADE_DIRECTIONS: readonly string[] = ["Import", "Export", "Domestic"];
export const SERVICE_NAMES: readonly string[] = ["ISHA", "Domestic"];

/**
 * A person's write of a Trade Direction or a Service Name, held to the lists as listedChoice holds the others. A Service
 * Name can be emptied; a Trade Direction can't, once the job has one: its statuses, tasks and tax date go by it.
 */
export function listedName(field: "tradeDirection" | "serviceName", sent: string, stored: string | null | undefined): { value: string } | { refusal: string } {
  const [name, was] = [sent.trim(), (stored ?? "").trim()];
  if (name === was) return { value: sent };
  const [label, list] = field === "tradeDirection" ? ["Trade Direction", TRADE_DIRECTIONS] : ["Service Name", SERVICE_NAMES];
  if (!name) return field === "tradeDirection" && was ? { refusal: "The Trade Direction can't be left empty" } : { value: "" };
  const listed = list.find((v) => v.toLowerCase() === name.toLowerCase());
  return listed ? { value: listed } : { refusal: `${label} must be one of ${list.join(", ")}` };
}

/**
 * A person's write of a shipment's Status or Invoicing Status, or a shipment's or master job's Freight Mode, held to
 * the lists: the value to store (a Freight Mode and an Invoicing Status in the listed spelling), or a refusal. One sent as it is stored is no change and goes on
 * as it is, so a job keeping a value from before the lists (an old "active", "Sea FCL") is saved as before.
 * `tradeDirection`: the job's, given when a status marked for another direction is to be refused, as the web's list
 * offers only the direction's own (SHP-3250); left out where the write re-marks the status itself (statusForDirection).
 */
export function listedChoice(field: "status" | "freightMode" | "invoicingStatus", sent: string, stored: string | null | undefined, tradeDirection?: string | null): { value: string } | { refusal: string } {
  if (sent.trim() === (stored ?? "").trim()) return { value: sent };
  if (field === "freightMode") {
    const mode = freightModeOf(sent);
    return mode === null ? { refusal: `Freight Mode must be one of ${FREIGHT_MODES.join(", ")}, or empty` } : { value: mode };
  }
  if (field === "invoicingStatus") {
    // Blank is filled with the default by the shipment's write (startingStateDefaults).
    if (!sent.trim()) return { value: "" };
    const listed = INVOICING_STATUSES.find((s) => s.toLowerCase() === sent.trim().toLowerCase());
    return listed ? { value: listed } : { refusal: `Invoicing Status must be one of ${INVOICING_STATUSES.join(", ")}` };
  }
  const status = SHIPMENT_STATUSES.find((s) => s === sent.trim());
  if (!status) return { refusal: `"${sent.trim()}" is not a shipment status: pick one of the Shipment Status list` };
  if (statusForDirection(status, tradeDirection) !== undefined) {
    return { refusal: `"${status}" does not fit this job: its Trade Direction is ${tradeDirection}. Pick a status marked [${directionTag(tradeDirection)}]` };
  }
  return { value: status };
}

// The shipment's figures stored as numbers (Total Weight in tons, Total Volume, the Commercial Invoice Value), with
// the most each column holds below 10^n.
export const NUMBER_FIELDS: Record<string, { label: string; digits: number }> = {
  totalWeightTons: { label: "Total Weight", digits: 10 },
  totalVolumeCbm: { label: "Total Volume", digits: 10 },
  commercialInvoiceValue: { label: "Commercial Invoice Value", digits: 12 },
};

const NEVER_NEGATIVE: ReadonlySet<string> = new Set(["totalWeightTons", "totalVolumeCbm"]);

/**
 * A shipment write's figures as they are stored, set on `data`: blank is none (null), a number is kept trimmed.
 * Anything else ("1,5", "abc", one too large for its column, a negative weight or volume) is refused - the reason is returned - instead of failing
 * in the database with an error nobody can read (a 500).
 */
export function numberFieldsRefusal(data: Record<string, unknown>): string | null {
  for (const [key, { label, digits }] of Object.entries(NUMBER_FIELDS)) {
    const value = data[key];
    if (typeof value !== "string") continue;
    const t = value.trim();
    if (!t) {
      data[key] = null;
      continue;
    }
    const n = Number(t);
    if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(t) || !Number.isFinite(n)) return `${label} must be a number`;
    if (Math.abs(n) >= 10 ** digits) return `${label} is too large`;
    if (n < 0 && NEVER_NEGATIVE.has(key)) return `${label} can't be negative`;
    data[key] = t;
  }
  return null;
}
