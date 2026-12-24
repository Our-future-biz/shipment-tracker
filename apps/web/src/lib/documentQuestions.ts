import { formatDateTime } from "@/lib/date";
import { CUSTOMS_DOCUMENT_TYPES } from "@/lib/documentTypes";

// What the app asks before customs' verdict on a document goes: a manager's Change, and a document deleted. Pure.

interface JudgedDocument {
  id: string;
  fileName: string;
  documentType: string;
  customsStatus: string;
  customsNote?: string;
  customsReviewedAt?: string | null;
  customsReviewedByName?: string;
}

/** What is around the document as the question is asked (hooks/useDocumentQuestion reads it). */
export interface DocumentSurroundings {
  /** The Customs Status the shipment shows; undefined when it could not be read. */
  customsStatus?: string;
  /** All the shipment's documents. */
  documents: readonly { id: string; documentType: string; customsStatus: string }[];
  /** Who asked for a change of this document and still waits for the answer; undefined when nobody does. */
  waitingRequestBy?: string;
  /** What could not be read as the question was asked: the rest here is then what the page had. */
  unread?: { shipment?: boolean; documents?: boolean; requests?: boolean };
}

/** Said while what is around the document is being read. */
export const READING_SHIPMENT = "Reading the shipment as it is now…";

const PENDING = "Paperwork Verification Pending";
const VERIFIED = "Paperwork Verified";
/** The steps set by hand, kept only while the paperwork stays verified. */
const AFTER_VERIFIED = ["Under Customs Clearance", "Customs Cleared/Released"];

/**
 * The Customs Status the shipment will show with these documents, as the server decides it (shipments
 * lib/managersCockpitExtra shownCustomsStatus, rule for rule); `now`: the one it shows. "Paperwork Verified" may turn
 * out as a later step set before the paperwork fell back: only the server knows it (statusMove says so).
 */
export function customsStatusWith(documents: readonly { documentType: string; customsStatus: string }[], now: string): string {
  const ofType = CUSTOMS_DOCUMENT_TYPES.map((type) => documents.filter((d) => d.documentType === type && d.customsStatus !== "declined"));
  if (ofType.some((docs) => docs.length === 0)) return "Waiting For Commercial Paperwork";
  if (!ofType.every((docs) => docs.every((d) => d.customsStatus === "approved"))) return PENDING;
  return AFTER_VERIFIED.includes(now) ? now : VERIFIED;
}

/** What may be out of date in the question, as it could not be read just now; "" when everything was read. */
function notRead({ unread }: DocumentSurroundings, withRequests: boolean): string {
  const may = [unread?.shipment && "its Customs Status", unread?.documents && "its documents", withRequests && unread?.requests && "the requests to change them"].filter((x): x is string => !!x);
  if (may.length === 0) return "";
  const list = may.length > 1 ? `${may.slice(0, -1).join(", ")} and ${may.at(-1)}` : may[0];
  return ` The shipment could not be read just now: ${list} may have changed since this page was read.`;
}

/** " The shipment's Customs Status changes from … to ….", "" when it stays or is not known. */
function statusMove(around: DocumentSurroundings, after: DocumentSurroundings["documents"]): string {
  const now = around.customsStatus;
  if (!now) return "";
  const next = customsStatusWith(after, now);
  if (next === now) return "";
  // A step set by hand before the paperwork fell back is still kept, unseen: with the paperwork verified it shows again.
  const kept = next === VERIFIED ? `, or back to “${AFTER_VERIFIED.join("” or “")}” if that was set before` : "";
  return ` The shipment's Customs Status changes from “${now}” to “${next}”${kept}.`;
}

/** "approved by Petr Novák on 06.11.2026 11:00" - the name and the time as far as they are known. */
function verdict(d: JudgedDocument): string {
  const by = d.customsReviewedByName ? ` by ${d.customsReviewedByName}` : "";
  const at = d.customsReviewedAt ? ` on ${formatDateTime(d.customsReviewedAt)}` : "";
  return `${d.customsStatus}${by}${at}`;
}

/** Before Change takes a verdict back: whose it is, and how the shipment's Customs Status moves with it. */
export function takeBackQuestion(d: JudgedDocument, around: DocumentSurroundings): string {
  // Taken back by a colleague just now.
  if (!d.customsStatus) return `"${d.fileName}" already waits for review: its verdict was taken back meanwhile.${notRead(around, false)}`;
  const reason = d.customsStatus === "declined" && d.customsNote ? ` The reason was: “${d.customsNote}”.` : "";
  const moves = statusMove(around, around.documents.map((x) => (x.id === d.id ? { ...x, customsStatus: "" } : x)));
  return `"${d.fileName}" was ${verdict(d)}.${reason} It will wait for review again.${moves}${notRead(around, false)} The shipment's History keeps the verdict.`;
}

/** Before a document is deleted: customs' approval, a request waiting for it and the Customs Status that go with it. */
export function deleteDocumentQuestion(d: JudgedDocument, around: DocumentSurroundings): string {
  const approved = d.customsStatus === "approved" ? ` Customs has it as ${verdict(d)}, and the approval goes with it.` : "";
  const request = around.waitingRequestBy ? ` The waiting request to change it, asked by ${around.waitingRequestBy}, ends too.` : "";
  const moves = statusMove(around, around.documents.filter((x) => x.id !== d.id));
  return `"${d.fileName}" will be deleted, the file with it. It cannot be brought back.${approved}${request}${moves}${notRead(around, true)}`;
}

/** What goes with a chat message that is deleted: the files sent with it, customs' approvals and the Customs Status (as deleteDocumentQuestion). */
export function deleteMessageQuestion(files: readonly JudgedDocument[], around: DocumentSurroundings & { waitingFor?: readonly string[] }): string {
  if (files.length === 0) return `The message will be deleted.${notRead(around, true)}`;
  const names = files.map((f) => `"${f.fileName}"`).join(", ");
  const going = files.length === 1 ? `The file sent with it, ${names}, is deleted too` : `The ${files.length} files sent with it, ${names}, are deleted too`;
  const approved = files
    .filter((f) => f.customsStatus === "approved")
    .map((f) => ` Customs has "${f.fileName}" as ${verdict(f)}, and the approval goes with it.`)
    .join("");
  const waiting = around.waitingFor?.length ? ` The waiting request to change ${around.waitingFor.map((n) => `"${n}"`).join(", ")} ends too.` : "";
  const kept = files.some((f) => / Charges$/.test(f.documentType)) ? " The document of an approved or paid supplier invoice stays in Documents." : "";
  const ids = new Set(files.map((f) => f.id));
  const moves = statusMove(around, around.documents.filter((x) => !ids.has(x.id)));
  return `${going}. This cannot be undone.${approved}${waiting}${kept}${moves}${notRead(around, true)}`;
}
