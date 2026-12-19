import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { auth, customers, fx, invoicing, quotes, shipments, trucking, warehouse } from "~encore/clients";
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

function within<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(APIError.unavailable("It took too long to answer")), PART_WITHIN_MS);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

async function readPart(part: string): Promise<BellPart> {
  if (!Object.hasOwn(READS, part)) return { part, code: "not_found", message: "The bell has no such part" };
  try {
    return { part, data: await within<unknown>(READS[part as keyof typeof READS]()) };
  } catch (err) {
    if (err instanceof APIError) return { part, code: err.code, message: err.message };
    log.error(err, "bell: a part was not read", { part });
    return { part, code: "internal", message: "an internal error occurred" };
  }
}

class BellService {
  /** The named parts, each once, read at the same time. */
  async read(parts: string): Promise<BellPart[]> {
    const asked = [...new Set(parts.split(",").map((p) => p.trim()).filter(Boolean))];
    if (!asked.length) throw APIError.invalidArgument("Name the parts of the bell to read");
    if (asked.length > BELL_PARTS.length * 2) throw APIError.invalidArgument("Too many parts");
    return Promise.all(asked.map(readPart));
  }
}

export const bellService = new BellService();
