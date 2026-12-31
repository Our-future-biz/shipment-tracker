import type { ShipmentHistoryEntry } from "../interfaces/interfaces";
import { CLAIM_HISTORY } from "./cargoClaim";
import { ABSENCE_COVER_ACTOR, ABSENCE_COVER_FIELD } from "./absenceCover";
import { COST_HISTORY } from "./costHistory";
import { CUTOFF_DISMISSED_FIELD } from "./cutoffDismissals";
import { CUSTOMS_STATUS_BY_DOCUMENTS_FIELD, DOCUMENT_DELETED_FIELD, DOCUMENT_REPLACED_FIELD, DOCUMENT_REVIEW_FIELD } from "./documentHistory";
import { HAND_OVER_FIELD } from "./handOver";
import { NUDGE_FIELD } from "./nudge";
import { RELEASE_REQUEST_FIELD } from "./releaseRequest";
import { PREPAYMENT_UNCHECKED_FIELD } from "./releaseUnchecked";
import { REMEASURE_ACCEPTED, REMEASURE_COSTS_CHECKED } from "./remeasureAccept";
import { REMEASURE_CUSTOMER_TOLD, REMEASURE_INFORMED } from "./remeasureNotice";
import { TRACKING_KINDS, isTrackingKind } from "./trackingEvents";

// A job's history as a manager reads it (Council Outlay 11, step 6): every row of shipment_audit,
// the newest first, with who and when. The API keeps no catalogue of the job's field labels - the
// web's lib/columnConfig does - so a field of the job is answered by its key alone (label null) and
// the web labels it; what the app writes itself under a key of its own is labelled here. Pure;
// tested in tests/shipmentHistory.test.ts.

export const HISTORY_PAGE_SIZE = 50;
export const HISTORY_PAGE_MAX = 100;
/** A text is cut at this many characters. */
export const HISTORY_VALUE_MAX = 2000;
/** A list or record kept as JSON (cargo lines, containers) goes whole up to this, some 400 lines: cut, it no longer reads as one. */
export const HISTORY_RECORD_MAX = 100_000;

/** A manager's "Send again" of what the shipment could not pass on (services/shipmentSendAgain). */
export const SENT_AGAIN_FIELD = "sentAgain";

/** The day a Co-Loading handling agent says the cargo came to its warehouse (repositories/coLoadingAgentQueue setReceived). */
export const AGENT_RECEIVED_FIELD = "agentReceivedOn";
/** What that agent measured and what is damaged, and that one of our people accepted its figures (lib/coLoadingAgentMeasure), in words. */
export const AGENT_MEASURED_FIELD = "agentMeasured";
export const AGENT_MEASURED_ACCEPTED_FIELD = "agentMeasuredAccepted";

/** The entries the app writes under a key of its own, by key. */
const OWN_LABELS: Record<string, string> = {
  [CLAIM_HISTORY.created]: "Claim added",
  [CLAIM_HISTORY.status]: "Claim status",
  [CLAIM_HISTORY.owner]: "Claim owner",
  [CLAIM_HISTORY.changed]: "Claim changed",
  [CLAIM_HISTORY.fromTrucking]: "Added to the claim from Trucking",
  [CLAIM_HISTORY.lateNotice]: "Late notice: the insurer knows",
  [CLAIM_HISTORY.deleted]: "Claim deleted",
  [HAND_OVER_FIELD]: "Handed over by a manager",
  [ABSENCE_COVER_FIELD]: "Holiday Cover while away",
  [NUDGE_FIELD]: "Nudged by a manager",
  [CUTOFF_DISMISSED_FIELD]: "Missed cut-off dismissed",
  [RELEASE_REQUEST_FIELD]: "Release request",
  [REMEASURE_ACCEPTED]: "Remeasurement accepted",
  [REMEASURE_COSTS_CHECKED]: "Remeasurement: quantities checked on Costs",
  [REMEASURE_INFORMED]: "Remeasurement: Operations informed",
  [REMEASURE_CUSTOMER_TOLD]: "Remeasurement: customer told",
  paymentOverride: "Released before payment",
  [PREPAYMENT_UNCHECKED_FIELD]: "Prepayment not checked",
  [DOCUMENT_REVIEW_FIELD]: "Customs' review of a document",
  [DOCUMENT_REPLACED_FIELD]: "Approved document replaced",
  [DOCUMENT_DELETED_FIELD]: "Approved document deleted",
  [CUSTOMS_STATUS_BY_DOCUMENTS_FIELD]: "Customs Status, following the documents",
  freeTime: "Free time",
  // services/truckingQuoteLines QUOTE_LINE_REPLACED_FIELD (kept as text here: lib never imports a service).
  quoteLineReplacedByTrucking: "Quote line replaced by Trucking",
  [AGENT_RECEIVED_FIELD]: "Cargo received by the handling agent",
  [AGENT_MEASURED_FIELD]: "Cargo measured by the handling agent",
  [AGENT_MEASURED_ACCEPTED_FIELD]: "The handling agent's figures accepted for the box",
  [SENT_AGAIN_FIELD]: "Sent again to the other modules",
  [COST_HISTORY.buying]: "Buying cost",
  [COST_HISTORY.selling]: "Selling cost",
  [COST_HISTORY.copied]: "Costs copied",
  deletedAt: "Shipment deleted",
};

/** The entries kept under a key that starts so, with what follows it named after the label. */
const OWN_PREFIXES: readonly { prefix: string; label: string }[] = [
  { prefix: "task:", label: "Task tick taken back" },
  { prefix: "trackingEvent:", label: "Tracking event" },
];

/** The start of the value a tick the app set itself is kept with (services/masterJobFilings markSent); one taken back says "taken back". */
const TICKED = "ticked";

/** The label of a key the app writes itself; null for a field of the job (the web labels it). `newValue`: tells a tick set from one taken back. */
export function historyLabel(field: string, newValue: string | null = null): string | null {
  if (field in OWN_LABELS) return OWN_LABELS[field]!;
  const own = OWN_PREFIXES.find((p) => field.startsWith(p.prefix));
  if (!own) return null;
  const key = field.slice(own.prefix.length);
  // An event by its name; a task by its key, which the web's checklist names.
  const label = own.prefix === "task:" && newValue?.startsWith(TICKED) ? "Task ticked" : own.label;
  return `${label}: ${isTrackingKind(key) ? TRACKING_KINDS[key].label : key}`;
}

/** A value as the page gets it: whole up to HISTORY_VALUE_MAX characters (a record: HISTORY_RECORD_MAX), cut with "…" beyond. */
export function historyValue(value: string | null): { value: string | null; cut: boolean } {
  const max = /^[[{]/.test(value ?? "") ? HISTORY_RECORD_MAX : HISTORY_VALUE_MAX;
  if (value === null || value.length <= max) return { value, cut: false };
  return { value: `${value.slice(0, max)}…`, cut: true };
}

/** The page size asked for, within 1 and HISTORY_PAGE_MAX; HISTORY_PAGE_SIZE when not asked. */
export function historyLimit(asked: number | undefined): number {
  if (asked === undefined || !Number.isFinite(asked)) return HISTORY_PAGE_SIZE;
  return Math.min(HISTORY_PAGE_MAX, Math.max(1, Math.floor(asked)));
}

/** How a user is named who can't be found at all: one deactivated since is still found, and named (auth.userLookup withDeactivated). */
export const FORMER_USER = "former user";

type HistoryRowRead = { id: string; userId: string; field: string; oldValue: string | null; newValue: string | null; changedAt: Date };

/** A save, as rows of the same save share it: who wrote it and when, to the millisecond. */
const saveOf = (row: Pick<HistoryRowRead, "userId" | "changedAt">) => `${row.userId}|${row.changedAt.getTime()}`;

/**
 * The saves of `rows` the dated Holiday Cover's job made (lib/absenceCover): those with one of its own
 * lines. It writes as the company's service identity, which Trucking writes as too - named
 * "Trucking (system)" - so its rows are named apart (m26). A save cut by the page's end is named so
 * only on the page that holds the job's line.
 */
export const absenceCoverSaves = (rows: readonly HistoryRowRead[]): ReadonlySet<string> => new Set(rows.filter((r) => r.field === ABSENCE_COVER_FIELD).map(saveOf));

/**
 * A row read, as the page shows it, with who by name and e-mail. `who`: the users the look-up found,
 * by id; one it did not find is a "former user". Null when the look-up failed: then nobody is named.
 * A row of a save of the Holiday Cover's job (`coverSaves`, absenceCoverSaves) is named as that job.
 */
export function historyEntry(row: HistoryRowRead, who: ReadonlyMap<string, { name: string; email: string }> | null, coverSaves: ReadonlySet<string> = new Set()): ShipmentHistoryEntry {
  // The id of the Trucking exception is kept there, so it is added once: nothing to read.
  const oldValue = historyValue(row.field === CLAIM_HISTORY.fromTrucking ? null : row.oldValue);
  const newValue = historyValue(row.newValue);
  const person = coverSaves.has(saveOf(row)) ? { name: ABSENCE_COVER_ACTOR, email: "" } : who ? (who.get(row.userId) ?? { name: FORMER_USER, email: "" }) : undefined;
  return {
    id: row.id,
    field: row.field,
    label: historyLabel(row.field, row.newValue),
    oldValue: oldValue.value,
    newValue: newValue.value,
    cut: oldValue.cut || newValue.cut,
    changedAt: row.changedAt.toISOString(),
    userId: row.userId,
    userName: person?.name ?? "",
    userEmail: person?.email ?? "",
  };
}
