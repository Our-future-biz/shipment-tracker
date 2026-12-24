import { businessDay, businessTime } from "../../../lib/businessDate";
import { documentTypeLabel } from "./requiredDocuments";

// What the shipment's History says about its documents: customs' verdict on one given, declined with its reason or
// taken back, an approved one replaced or deleted, and the customs status its documents moved. Each under a key of
// its own (lib/shipmentHistory labels them). Pure.

export const DOCUMENT_REVIEW_FIELD = "documentReview";
export const DOCUMENT_REPLACED_FIELD = "documentReplaced";
export const DOCUMENT_DELETED_FIELD = "documentDeleted";
/**
 * The customs status when the documents moved it. Not under "customsStatus": the newest line of that key says who set
 * the stored step by hand and when (services/customsClearedBy.service, lib/trackingTimeline, the managers' cockpit).
 */
export const CUSTOMS_STATUS_BY_DOCUMENTS_FIELD = "customsStatusByDocuments";
export const DOCUMENT_HISTORY_FIELDS: readonly string[] = [DOCUMENT_REVIEW_FIELD, DOCUMENT_REPLACED_FIELD, DOCUMENT_DELETED_FIELD, CUSTOMS_STATUS_BY_DOCUMENTS_FIELD];

interface NamedDocument {
  fileName: string;
  documentType: string;
}
interface Verdict {
  customsStatus: string;
  customsNote?: string;
  customsReviewedAt?: Date | null;
}

export const documentName = (d: NamedDocument): string => (d.documentType ? `${d.fileName} (${documentTypeLabel(d.documentType)})` : d.fileName);

/** "24.12.2026 07:46" in Prague, as the web writes the dates of the rest of the History. */
const when = (at: Date) => `${businessDay(at).split("-").reverse().join(".")} ${businessTime(at)}`;

/** A verdict in words: "approved", "declined — Blurred", "waiting for review". `by`: who gave it, for one that goes (with the day it was given). */
export function verdictWords(v: Verdict, by?: string): string {
  if (v.customsStatus !== "approved" && v.customsStatus !== "declined") return "waiting for review";
  const reason = v.customsStatus === "declined" && v.customsNote?.trim() ? ` — ${v.customsNote.trim()}` : "";
  const given = by === undefined ? "" : [by && ` by ${by}`, v.customsReviewedAt && ` on ${when(v.customsReviewedAt)}`].filter(Boolean).join("");
  return `${v.customsStatus}${given}${reason}`;
}

/** The two sides of a review's line. `by`: who had given the verdict it changes. */
export const reviewLine = (before: NamedDocument & Verdict, after: NamedDocument & Verdict, by: string) => ({
  oldValue: `${documentName(before)}: ${verdictWords(before, by)}`,
  newValue: `${documentName(after)}: ${verdictWords(after)}`,
});
