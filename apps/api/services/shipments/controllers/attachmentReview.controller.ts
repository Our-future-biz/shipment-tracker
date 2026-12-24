import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { attachmentService } from "../services/attachment.service";
import type { AttachmentCustomsStatus, AttachmentItem } from "../interfaces/interfaces";

/**
 * Customs review of a document; "" puts it back to pending. A declined document carries a
 * reason the operations team sees in the Documents tab. A regular user is refused the approval of
 * a document they uploaded themselves ("You uploaded this document: a colleague or a manager
 * approves it", lib/documentRules): declining it stays theirs, and a manager may approve their own.
 * Only the documents customs reviews get a verdict, not the shipping documents. `expected`: the verdict
 * the page showed; one somebody else changed meanwhile is not written over (left out: not checked).
 */
interface AttachmentReviewRequest {
  shipmentId: string;
  attachmentId: string;
  status: AttachmentCustomsStatus;
  /** Why it is declined, at most 1,000 characters (the service says so); more than this never gets that far. */
  note?: string & MaxLen<10000>;
  expected?: AttachmentCustomsStatus;
}

interface AttachmentReviewResponse {
  attachment: AttachmentItem;
}

export const attachmentReview = api(
  { expose: true, auth: true, method: "PATCH", path: "/shipments/:shipmentId/attachments/:attachmentId/review" },
  async (req: AttachmentReviewRequest): Promise<AttachmentReviewResponse> => {
    const auth = getAuthData()!;
    const attachment = await attachmentService.review(
      req.shipmentId,
      req.attachmentId,
      auth.companyID,
      req.status,
      req.note ?? "",
      auth.userID,
      auth.role,
      req.expected,
    );
    return { attachment };
  },
);
