import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { attachmentService } from "../services/attachment.service";
import type { AttachmentCustomsStatus, AttachmentItem } from "../interfaces/interfaces";

/**
 * Assign a business document type (Invoice, Packing list, …) to an uploaded file. `expected`: customs' verdict the
 * page showed; when it is another one now, the type is not changed, as that would take the verdict away unseen
 * (left out: not checked).
 */
interface AttachmentClassifyRequest {
  shipmentId: string;
  attachmentId: string;
  documentType: string;
  expected?: AttachmentCustomsStatus;
}

interface AttachmentClassifyResponse {
  attachment: AttachmentItem;
}

export const attachmentClassify = api(
  { expose: true, auth: true, method: "PATCH", path: "/shipments/:shipmentId/attachments/:attachmentId/type" },
  async (req: AttachmentClassifyRequest): Promise<AttachmentClassifyResponse> => {
    const auth = getAuthData()!;
    return { attachment: await attachmentService.classify(req.shipmentId, req.attachmentId, auth.companyID, req.documentType, auth.userID, auth.role, req.expected) };
  },
);
