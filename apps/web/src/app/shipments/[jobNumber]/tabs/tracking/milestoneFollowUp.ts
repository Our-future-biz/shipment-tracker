import { dayEditWarning } from "@/lib/atdWarning";
import { getFilteredStatusOptions } from "@/lib/columnConfig";
import { formatDate } from "@/lib/date";
import { CANCELLED_STATUS } from "@/lib/enums";
import { isBillingStatus } from "@/app/shipments/_components/billingRelease";

// The checks of the days are shared with the master jobs.
export { ATD_DAYS_BEFORE_ETD, atdEditWarning, atdWarning, dayEditWarning } from "@/lib/atdWarning";

// What the Record an event dialog says after a milestone (user council O3, owner's answer Q4 (a)):
// Shipment Status stays a field set by hand - recording "Departed" writes the ATD, never the status -
// so the dialog offers the status that usually follows, for the user to tick or pick; nothing
// changes by itself. And an ATD that reads before the cargo's Closing, or days before the ETD, is
// warned about (never refused): it is most often a typing slip on the tax date. Pure, so it is unit-tested.

/** The Shipment Status a milestone usually leads to, by Trade Direction (a Trucking job records nothing here). */
const NEXT_STATUS: Record<string, Partial<Record<string, string>>> = {
  // "Loaded - Customs Clearance In Progress" is the cargo loaded at the shipper, not on board at the
  // POL (that comes after export clearance): offered after the pick-up (mock council S7-Q2 / R14).
  Export: {
    picked_up: "Loaded - Customs Clearance In Progress [EXP]",
    departed: "Pre-Alert Sent [EXP]",
  },
  Import: {
    departed: "Pre-Alert Received - Further Transport To Be Booked [IMP]",
    arrived: "Arrival Notice Sent - Waiting For Instructions [IMP]",
    discharged: "Arrival Notice Sent - Waiting For Instructions [IMP]",
  },
};

/**
 * How far along each status is, by direction: the dropdown's order is not the order a job goes
 * through (an import's "Arrival Notice Sent" is listed before "Pre-Alert Received"), so a status is
 * suggested only when it is further than the job's - never a step back. Equal ranks are steps a job
 * may take in any order.
 */
const STATUS_RANK: Record<string, number> = {
  "Booking Confirmation Pending [IMP]": 0,
  "All Done - Waiting To Be Shipped [IMP]": 1,
  "Pre-Alert Received - Further Transport To Be Booked [IMP]": 2,
  "Arrival Notice Sent - Waiting For Instructions [IMP]": 3,
  "Booked For Further Transport [IMP]": 4,
  "Delivery Date Pending From Customer [IMP]": 4,
  "Customs Clearance Pending [IMP]": 4,
  "Booking Confirmation Pending [EXP]": 0,
  "Pick Up Date Pending From Customer [EXP]": 1,
  "All Done - Waiting To Be Shipped [EXP]": 2,
  "Loaded - Customs Clearance In Progress [EXP]": 3,
  "Pre-Alert Sent [EXP]": 4,
};

/** The milestones after which the next step is billing: released by hand on the job, with its own checks. */
const BILLING_NEXT = new Set(["delivered"]);

const isBilled = (status: string | null | undefined) => /^Billed \[/.test((status ?? "").trim());

/**
 * The statuses the dialog may offer instead: the job's direction's, but not the one it reads.
 * Billing is left out - its release asks what the job still lacks first, on the job page - and so
 * are Billed and Cancelled.
 */
export function offerableStatuses(tradeDirection: string | null | undefined, current: string | null | undefined): string[] {
  const now = (current ?? "").trim();
  return getFilteredStatusOptions(tradeDirection).filter((s) => s !== "---" && s !== CANCELLED_STATUS && s !== now && !isBillingStatus(s) && !isBilled(s));
}

export interface StatusOffer {
  /** The status preselected (the box is still unticked), or "" when it would be no step forward. */
  suggested: string;
  /** What may be picked instead. */
  options: string[];
}

/**
 * What the dialog offers after a milestone of `kind`: its usual next status - unless the job is
 * already that far or further, or is in billing or cancelled - and the statuses to pick from
 * instead. Null for a kind that suggests none, and for a job past it all.
 */
export function statusOfferAfter(kind: string, shipment: { tradeDirection?: string | null; status?: string | null }): StatusOffer | null {
  const next = NEXT_STATUS[shipment.tradeDirection ?? ""]?.[kind];
  const now = (shipment.status ?? "").trim();
  if (!next || isBillingStatus(now) || isBilled(now) || now === CANCELLED_STATUS) return null;
  const options = offerableStatuses(shipment.tradeDirection, now);
  const rankNow = STATUS_RANK[now];
  const ahead = rankNow === undefined || (STATUS_RANK[next] ?? 0) > rankNow;
  return { suggested: ahead && options.includes(next) ? next : "", options };
}

/**
 * What the dialog adds when the status to set says a notice went out: recording the event sends no
 * pre-alert or arrival notice, so the status is set only if it was sent (mock council S7-Q3 / R15).
 */
export function sentOnlyHint(status: string | null | undefined): string {
  const s = (status ?? "").trim();
  if (/^Pre-Alert Sent\b/.test(s)) return "Only if the pre-alert was sent: recording the event sends none.";
  if (/^Arrival Notice Sent\b/.test(s)) return "Only if the arrival notice was sent: recording the event sends none.";
  return "";
}

/** After a delivery: the job is next released for billing, which is done on the job page; "" otherwise. */
export function billingHintAfter(kind: string, status: string | null | undefined): string {
  if (!BILLING_NEXT.has(kind) || isBillingStatus(status) || isBilled(status) || (status ?? "").trim() === CANCELLED_STATUS) return "";
  return "Once its costs and sales are in, release the job for billing: Shipment Status → Billing on the job page.";
}

/** The actual date each milestone sets (lib/trackingEvents on the server). */
const ACTUAL_DATE_OF = { departed: "actualDeparture", arrived: "actualArrival", delivered: "actualDeliveryDate" } as const;
/** The events whose date a master job carries: changed on one of its shipments, it changes on them all. */
const ON_MASTER_JOB = new Set(["departed", "arrived", "etd_changed", "eta_changed"]);

/** Said after what an event of `kind` sets, when its date goes to the master job too; "" otherwise. `onMasterJob`: on one, and in its box. */
export const masterJobToo = (kind: string, onMasterJob: boolean): string =>
  onMasterJob && ON_MASTER_JOB.has(kind) ? " It changes on the master job and all its shipments too." : "";

type ActualDates = Partial<Record<(typeof ACTUAL_DATE_OF)[keyof typeof ACTUAL_DATE_OF], string | null>>;

/**
 * The day (YYYY-MM-DD) the shipment already has in the actual date a milestone of `kind` sets, "" for
 * none; undefined for a kind that sets none (a new ETD or ETA is a plan, there to be moved).
 */
export function actualDayHeld(kind: string, shipment: ActualDates): string | undefined {
  if (!Object.hasOwn(ACTUAL_DATE_OF, kind)) return undefined;
  return (shipment[ACTUAL_DATE_OF[kind as keyof typeof ACTUAL_DATE_OF]] ?? "").slice(0, 10);
}

/** The date each kind of event sets that has a place in the journey's order: the actual ones, and a new ETD or ETA. */
const DATE_OF: Record<string, string> = { ...ACTUAL_DATE_OF, etd_changed: "estimatedDeparture", eta_changed: "estimatedArrival" };

/** What looks wrong about the day of an event, as the same day typed on Key Dates is warned about; "" for nothing. */
export const eventDayWarning = (kind: string, day: string, shipment: Parameters<typeof dayEditWarning>[2]): string =>
  Object.hasOwn(DATE_OF, kind) ? dayEditWarning(DATE_OF[kind]!, day, shipment) : "";

/** What the dialog asks before a day already known is replaced by another (owner's decision of 25 Dec 2026). */
export function replaceDayQuestion(kind: string, sets: string, held: string, day: string, onMasterJob: boolean): string {
  return `The ${sets} is already ${formatDate(held)}. Saving puts ${formatDate(day)} in its place.${masterJobToo(kind, onMasterJob)}`;
}
