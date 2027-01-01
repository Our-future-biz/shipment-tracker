import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { auth, customers, fx, invoicing, quotes, shipments, trucking, warehouse } from "~encore/clients";
import type { Actor } from "../../../lib/rbac";
import type { BellPart } from "../interfaces/interfaces";

// Each part of the bell and the endpoint it is read from. The web asks by these names
// (apps/web lib/bellRead); a part it does not find here it reads from that endpoint itself.
const READS = {
  shipmentMentions: () => shipments.commentMentions(),
  quoteMentions: () => quotes.quoteCommentMentions(),
  noticeboard: () => auth.announcementList(),
  fxAlerts: () => fx.fxAlerts(),
  warehouseAnswers: () => quotes.salesQuoteWarehouseInquiryAnswers(),
  marginInquiries: () => quotes.salesQuoteMarginInquiryForMe(),
  customsOfficeAnswers: () => shipments.customsOfficeRequestAnswers(),
  customsOfficeWaiting: () => shipments.customsOfficeRequestList(),
  documentChangeAnswers: () => shipments.documentChangeRequestAnswers(),
  documentChangeWaiting: () => shipments.documentChangeRequestList(),
  releaseAnswers: () => shipments.releaseRequestAnswers(),
  releaseWaiting: () => shipments.releaseRequestList(),
  customsVerdicts: () => shipments.customsVerdictNotices(),
  trackingNotices: () => shipments.trackingBellNotices(),
  coverNotes: () => shipments.coverNotesForMe(),
  importInstructions: () => shipments.importInstructionsWaiting(),
  agentBookings: () => shipments.coLoadingAgentBookingsWaiting(),
  agentWork: () => shipments.coLoadingAgentWork(),
  sailingsToLookAt: () => shipments.coLoadingToLookAt(),
  sellingAmounts: () => invoicing.sellingAmountRequestForMe(),
  creditNotes: () => invoicing.creditNoteRequestForMe(),
  invoiceChanges: () => invoicing.invoiceChangeRequestForMe(),
  supplierInvoices: () => invoicing.supplierInvoiceForMe(),
  receivables: () => invoicing.receivableForMe(),
  supplierApprovals: () => customers.supplierApprovalList(),
  approvalChats: () => customers.approvalChatUnread(),
  warehouseHandovers: () => warehouse.warehouseHandoversForMe(),
  truckingNotices: () => trucking.truckingBell(),
  truckingApprovals: () => trucking.truckingManagersApprovals(),
} satisfies Record<string, () => Promise<unknown>>;

export const BELL_PARTS: readonly string[] = Object.keys(READS);

/** A part slower than this is given up, so it does not hold the others back. */
export const PART_WITHIN_MS = 10_000;

/**
 * A part given up goes on being read on the server. Asked again by the same person while that read still runs (the
 * browser's retry, the next beat), the new request waits for the same read instead of starting another, so a slow part
 * never runs two or three times at once; and its answer, when it comes, is given. A read older than this is not joined
 * any more: one that never answers does not hold its part for ever.
 */
export const RUN_JOINED_MS = 60_000;

const running = new Map<string, { since: number; work: Promise<unknown> }>();

/** `who`: whose read it is (the asker's user, company and role), so no one is given another person's answer. */
function readOnce(who: string, part: keyof typeof READS, now: number): Promise<unknown> {
  const key = `${who}\n${part}`;
  const held = running.get(key);
  if (held && now - held.since < RUN_JOINED_MS) return held.work;
  const run = { since: now, work: READS[part]() as Promise<unknown> };
  running.set(key, run);
  const done = () => {
    if (running.get(key) === run) running.delete(key);
  };
  run.work.then(done, done);
  return run.work;
}

/** For the tests: no read is running any more. */
export const forgetRunning = (): void => running.clear();

function within<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(APIError.unavailable("It took too long to answer")), PART_WITHIN_MS);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

async function readPart(who: string, part: string): Promise<BellPart> {
  if (!Object.hasOwn(READS, part)) return { part, code: "not_found", message: "The bell has no such part" };
  try {
    return { part, data: await within<unknown>(readOnce(who, part as keyof typeof READS, Date.now())) };
  } catch (err) {
    if (err instanceof APIError) return { part, code: err.code, message: err.message };
    log.error(err, "bell: a part was not read", { part });
    return { part, code: "internal", message: "an internal error occurred" };
  }
}

class BellService {
  /** The named parts, each once, read at the same time as `asker` (the signed-in user). */
  async read(parts: string, asker: Actor): Promise<BellPart[]> {
    const asked = [...new Set(parts.split(",").map((p) => p.trim()).filter(Boolean))];
    if (!asked.length) throw APIError.invalidArgument("Name the parts of the bell to read");
    if (asked.length > BELL_PARTS.length * 2) throw APIError.invalidArgument("Too many parts");
    const who = [asker.userID, asker.companyID, asker.role].join("|");
    return Promise.all(asked.map((part) => readPart(who, part)));
  }
}

export const bellService = new BellService();
