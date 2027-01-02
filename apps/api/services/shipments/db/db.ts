import { SQLDatabase } from "encore.dev/storage/sqldb";
import { drizzle } from "drizzle-orm/node-postgres";
import { servicePool } from "../../../lib/db/pool";
import * as shipmentSchema from "../schemas/shipment.schema";
import * as masterJobSchema from "../schemas/masterJob.schema";
import * as shipmentAuditSchema from "../schemas/shipmentAudit.schema";
import * as shipmentCommentSchema from "../schemas/shipmentComment.schema";
import * as shipmentCommentReadSchema from "../schemas/shipmentCommentRead.schema";
import * as shipmentClaimSchema from "../schemas/shipmentClaim.schema";
import * as shipmentNoteSchema from "../schemas/shipmentNote.schema";
import * as shipmentEventOutboxSchema from "../schemas/shipmentEventOutbox.schema";
import * as shipmentPushOutboxSchema from "../schemas/shipmentPushOutbox.schema";
import * as shipmentTaskSchema from "../schemas/shipmentTask.schema";
import * as shipmentAttachmentSchema from "../schemas/shipmentAttachment.schema";
import * as userPreferenceSchema from "../schemas/userPreference.schema";
import * as customsOfficeRequestSchema from "../schemas/customsOfficeRequest.schema";
import * as documentChangeRequestSchema from "../schemas/documentChangeRequest.schema";
import * as shipmentTrackingEventSchema from "../schemas/shipmentTrackingEvent.schema";
import * as shipmentCustomerNoticeSchema from "../schemas/shipmentCustomerNotice.schema";
import * as shipmentCustomerLinkSchema from "../schemas/shipmentCustomerLink.schema";
import * as shipmentImportInstructionSchema from "../schemas/shipmentImportInstruction.schema";
import * as shipmentTrackingReadSchema from "../schemas/shipmentTrackingRead.schema";
import * as shipmentNotesReadSchema from "../schemas/shipmentNotesRead.schema";
import * as masterJobCoverReadSchema from "../schemas/masterJobCoverRead.schema";
import * as masterJobDocumentSchema from "../schemas/masterJobDocument.schema";
import * as shipmentReleaseOverrideSchema from "../schemas/shipmentReleaseOverride.schema";
import * as shipmentReleaseRequestSchema from "../schemas/shipmentReleaseRequest.schema";
import * as shipmentCutoffDismissalSchema from "../schemas/shipmentCutoffDismissal.schema";
import * as coLoadingServiceSchema from "../schemas/coLoadingService.schema";
import * as coLoadingSailingSchema from "../schemas/coLoadingSailing.schema";
import * as coLoadingSailingShipmentSchema from "../schemas/coLoadingSailingShipment.schema";
import * as coLoadingBoxCostSchema from "../schemas/coLoadingBoxCost.schema";
import * as coLoadingSailingCheckSchema from "../schemas/coLoadingSailingCheck.schema";
import * as coLoadingFillerCallSchema from "../schemas/coLoadingFillerCall.schema";
import * as coLoadingSettingSchema from "../schemas/coLoadingSetting.schema";
import * as coLoadingPartyScreeningSchema from "../schemas/coLoadingPartyScreening.schema";
import * as coLoadingInvoicesInSchema from "../schemas/coLoadingInvoicesIn.schema";
import * as coLoadingTodoSchema from "../schemas/coLoadingTodo.schema";
import * as coLoadingAgentBookingSchema from "../schemas/coLoadingAgentBooking.schema";

export const DB = new SQLDatabase("shipments", {
  migrations: { path: "migrations", source: "drizzle" },
});

const pool = servicePool(DB.connectionString);

export const db = drizzle(pool, {
  schema: {
    ...shipmentSchema,
    ...masterJobSchema,
    ...shipmentAuditSchema,
    ...shipmentCommentSchema,
    ...shipmentCommentReadSchema,
    ...shipmentClaimSchema,
    ...shipmentNoteSchema,
    ...shipmentEventOutboxSchema,
    ...shipmentPushOutboxSchema,
    ...shipmentTaskSchema,
    ...shipmentAttachmentSchema,
    ...userPreferenceSchema,
    ...customsOfficeRequestSchema,
    ...documentChangeRequestSchema,
    ...shipmentTrackingEventSchema,
    ...shipmentCustomerNoticeSchema,
    ...shipmentCustomerLinkSchema,
    ...shipmentImportInstructionSchema,
    ...shipmentTrackingReadSchema,
    ...shipmentNotesReadSchema,
    ...masterJobCoverReadSchema,
    ...masterJobDocumentSchema,
    ...shipmentReleaseOverrideSchema,
    ...shipmentReleaseRequestSchema,
    ...shipmentCutoffDismissalSchema,
    ...coLoadingServiceSchema,
    ...coLoadingSailingSchema,
    ...coLoadingSailingShipmentSchema,
    ...coLoadingBoxCostSchema,
    ...coLoadingSailingCheckSchema,
    ...coLoadingFillerCallSchema,
    ...coLoadingSettingSchema,
    ...coLoadingPartyScreeningSchema,
    ...coLoadingInvoicesInSchema,
    ...coLoadingAgentBookingSchema,
    ...coLoadingTodoSchema,
  },
});

/** A transaction open on the shipments database (what db.transaction hands its callback). */
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
