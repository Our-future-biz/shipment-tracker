import { randomUUID } from "node:crypto";
import log from "encore.dev/log";
import { APIError } from "encore.dev/api";
import { invoicing } from "~encore/clients";
import type { Tx } from "../db/db";
import { shipmentAttachmentRepository } from "../repositories/shipmentAttachment.repository";
import type { ShipmentAttachmentRecord } from "../schemas/shipmentAttachment.schema";
import { attachmentBucket } from "../storage/attachmentBucket";
import { DOCUMENT_DELETED_FIELD, DOCUMENT_REPLACED_FIELD, DOCUMENT_REVIEW_FIELD, documentName, reviewLine, verdictWords } from "../lib/documentHistory";
import { APPROVED_DOCUMENT_REFUSAL, canManageDocuments, documentReviewRefusal, ownUploadApprovalRefusal, replaceApprovedRefusal } from "../lib/documentRules";
import { documentTypeLabel, documentTypeRefusal, isReviewedDocumentType } from "../lib/requiredDocuments";
import { selfClosedComment } from "../lib/selfClosed";
import { documentChangeRequestRepository } from "../repositories/documentChangeRequest.repository";
import { userNames } from "../../../lib/userNames";
import { withSuperadminNames } from "../../../lib/superadminNames";
import { attachmentContentUrl, companyOfContentToken } from "../lib/contentToken";
import { iso, isoOrNull } from "../../../lib/db/serialize";
import { isUuid } from "../../../lib/uuid";
import type { FileContent } from "../../../lib/fileContent";
import type { AttachmentCustomsStatus, AttachmentFileLink, AttachmentItem } from "../interfaces/interfaces";
import { documentTurn, type NoteHistory } from "./documentTurn";
import { shipmentService } from "./shipment.service";
import { moduleUploader } from "../lib/moduleUploader";
import { uploadType } from "../lib/uploadType";

/** An attachment row as the API shows it: who uploaded and reviewed it by name (the e-mail for a user with none; mock test of 21 Nov) and the uploader's id, a download link, no storage key. */
function toItem(row: ShipmentAttachmentRecord, names: Map<string, string>): AttachmentItem {
  return {
    id: row.id,
    shipmentId: row.shipmentId,
    fileName: row.fileName,
    fileSize: row.fileSize,
    fileType: row.fileType,
    contentUrl: attachmentContentUrl(row.shipmentId, row.id, row.companyId),
    createdAt: iso(row.createdAt),
    documentType: row.documentType,
    customsStatus: row.customsStatus,
    customsNote: row.customsNote,
    customsReviewedAt: isoOrNull(row.customsReviewedAt),
    uploadedByName: (row.uploadedById && names.get(row.uploadedById)) || moduleUploader(row.sourceRef) || "Unknown",
    // The id too: a name is no identity, so the page tells the user's own upload by it (mock test S19-175).
    uploadedById: row.uploadedById ?? null,
    customsReviewedByName: row.customsReviewedById ? names.get(row.customsReviewedById) || "Unknown" : "",
  };
}

export interface NewAttachment {
  fileName: string;
  fileType: string;
  contentBase64: string;
  documentType: string;
}

/** What a handed-over file's name starts with once its module replaced it (a Trucking POD, Owl Council 3, T5). */
export const REPLACED_PREFIX = "REPLACED – ";

/** The names one document shows - who uploaded it and who reviewed it for customs - and those of `others`. */
const namesOf = async (row: Pick<ShipmentAttachmentRecord, "uploadedById" | "customsReviewedById">, ...others: string[]) =>
  withSuperadminNames(await userNames(), [row.uploadedById, row.customsReviewedById, ...others]);

/** The longest reason a declined document takes (as a request's: services/documentChangeRequest). */
const MAX_REASON = 1000;

const nameIn = (names: Map<string, string>, id: string | null): string => (id && names.get(id)) || "";

/** The history's line of a verdict given, taken back, or cleared with the document's type. */
const noteReview = async (note: NoteHistory, before: ShipmentAttachmentRecord, after: ShipmentAttachmentRecord, names: Map<string, string>): Promise<void> => {
  const { oldValue, newValue } = reviewLine(before, after, nameIn(names, before.customsReviewedById));
  await note(DOCUMENT_REVIEW_FIELD, oldValue, newValue);
};

/** What somebody is told whose verdict comes after another's they had not seen. */
function changedMeanwhile(now: ShipmentAttachmentRecord, names: Map<string, string>, unsaved: "answer" | "change of its type"): string {
  const who = (now.customsReviewedById && names.get(now.customsReviewedById)) || "Somebody";
  const did = now.customsStatus === "approved" ? `${who} has approved it` : now.customsStatus === "declined" ? `${who} has declined it${now.customsNote ? ` (${now.customsNote})` : ""}` : "its review was taken back";
  return `This document was judged meanwhile: ${did}. Your ${unsaved} was not saved - look at the document again`;
}

class AttachmentService {
  async list(shipmentId: string, companyId: string): Promise<AttachmentItem[]> {
    await shipmentService.requireLive(shipmentId, companyId);
    const [rows, names] = await Promise.all([
      shipmentAttachmentRepository.listByShipmentId(shipmentId, companyId),
      userNames(),
    ]);
    const everybody = await withSuperadminNames(names, rows.flatMap((r) => [r.uploadedById, r.customsReviewedById]));
    return rows.map((r) => toItem(r, everybody));
  }

  /**
   * One file's name, type and signed link, for another service that shows it (a supplier invoice's read document on
   * Accounts Payable); null when it is no longer among the shipment's documents.
   */
  async fileLink(shipmentId: string, id: string, companyId: string): Promise<AttachmentFileLink | null> {
    // As the content endpoint: a deleted shipment's files are no longer handed out.
    if (!isUuid(shipmentId) || !isUuid(id) || !(await shipmentService.isLive(shipmentId, companyId))) return null;
    const row = await shipmentAttachmentRepository.getForShipment(id, shipmentId, companyId);
    return row ? { fileName: row.fileName, fileType: row.fileType, contentUrl: attachmentContentUrl(row.shipmentId, row.id, row.companyId) } : null;
  }

  /** Stores the bytes, then the record; when the record can't be written, the stored bytes go again. */
  async create(shipmentId: string, companyId: string, file: NewAttachment, uploadedById: string): Promise<AttachmentItem> {
    await shipmentService.requireLive(shipmentId, companyId);
    // Every document comes with its file: a row without one would list a document nobody can open.
    const bytes = Buffer.from(file.contentBase64, "base64");
    if (bytes.length === 0) throw APIError.invalidArgument("The file is empty");
    const unknown = documentTypeRefusal(file.documentType);
    if (unknown) throw APIError.invalidArgument(unknown);
    const storageKey = `${shipmentId}/${randomUUID()}`;
    await attachmentBucket.upload(storageKey, bytes, { contentType: uploadType(file.fileType) });
    try {
      const row = await documentTurn(shipmentId, companyId, uploadedById, (tx) =>
        shipmentAttachmentRepository.createForCompany(
          companyId,
          {
            shipmentId,
            fileName: file.fileName,
            // The size of what was stored, not what the browser said.
            fileSize: bytes.length,
            fileType: file.fileType,
            storageKey,
            documentType: file.documentType,
            uploadedById,
          },
          tx,
        ),
      );
      return toItem(row, await namesOf(row));
    } catch (err) {
      await attachmentBucket
        .remove(storageKey)
        .catch((removeErr: unknown) => log.warn(removeErr, "an attachment's bytes were left after a failed save", { storageKey }));
      throw err;
    }
  }

  /**
   * A file another module hands over, once per `sourceRef`: a retry finds the first copy. The bytes
   * are stored first and removed again when another delivery got there meanwhile.
   */
  async addFromModule(
    shipmentId: string,
    companyId: string,
    file: { fileName: string; fileType: string; contentBase64: string; documentType: string; sourceRef: string },
    uploadedById: string,
  ): Promise<{ created: boolean }> {
    await shipmentService.requireLive(shipmentId, companyId);
    if (await shipmentAttachmentRepository.findBySourceRef(shipmentId, companyId, file.sourceRef)) return { created: false };
    const bytes = Buffer.from(file.contentBase64, "base64");
    const storageKey = `${shipmentId}/${randomUUID()}`;
    await attachmentBucket.upload(storageKey, bytes, { contentType: uploadType(file.fileType) });
    const { fileName, fileType, documentType, sourceRef } = file;
    let created: boolean;
    try {
      created = await documentTurn(shipmentId, companyId, uploadedById, (tx) =>
        shipmentAttachmentRepository.addOnce({ companyId, shipmentId, fileName, fileSize: bytes.length, fileType, storageKey, documentType, uploadedById, sourceRef }, tx),
      );
    } catch (err) {
      if (await this.recordStands(shipmentId, companyId, sourceRef, storageKey)) {
        log.warn(err, "a handed-over file was stored, what follows it failed", { shipmentId, sourceRef });
        return { created: true };
      }
      throw err;
    }
    if (!created) await attachmentBucket.remove(storageKey).catch((err: unknown) => log.warn(err, "a duplicate handed-over file was not removed", { storageKey }));
    return { created };
  }

  /**
   * After a failed write of a file's record: whether the record stands all the same (the commit went through, its answer
   * did not). When it does not, the stored bytes go again; when that can't be read, they are left rather than taken from
   * under it.
   */
  private async recordStands(shipmentId: string, companyId: string, sourceRef: string, storageKey: string): Promise<boolean> {
    const stored = await shipmentAttachmentRepository.findBySourceRef(shipmentId, companyId, sourceRef).catch(() => undefined);
    if (stored?.storageKey === storageKey) return true;
    if (stored !== undefined) {
      await attachmentBucket
        .remove(storageKey)
        .catch((removeErr: unknown) => log.warn(removeErr, "an attachment's bytes were left after a failed save", { storageKey }));
    }
    return false;
  }

  /**
   * A file that belongs to one decision, stored together with it or not at all: the bytes first, then `work`, which
   * writes the file's record with `storeRecord` in its own transaction. When that comes to nothing the bytes go again;
   * a failure after its commit is only logged, as what was decided stands.
   */
  async addTogether(
    shipmentId: string,
    companyId: string,
    file: { fileName: string; fileType: string; contentBase64: string; documentType: string; sourceRef: string },
    uploadedById: string | null,
    work: (storeRecord: (tx: Tx) => Promise<void>) => Promise<void>,
  ): Promise<void> {
    const bytes = Buffer.from(file.contentBase64, "base64");
    const storageKey = `${shipmentId}/${randomUUID()}`;
    await attachmentBucket.upload(storageKey, bytes, { contentType: uploadType(file.fileType) });
    const { fileName, fileType, documentType, sourceRef } = file;
    try {
      await work(async (tx) => {
        await shipmentAttachmentRepository.addOnce({ companyId, shipmentId, fileName, fileSize: bytes.length, fileType, storageKey, documentType, uploadedById, sourceRef }, tx);
      });
    } catch (err) {
      if (await this.recordStands(shipmentId, companyId, sourceRef, storageKey)) {
        log.warn(err, "a decision and its file were stored, what follows them failed", { shipmentId, sourceRef });
        return;
      }
      throw err;
    }
  }

  /** A handed-over file was replaced in its module (a Trucking POD): its name starts "REPLACED – ", once. Whether one was marked. */
  async markReplacedFromModule(shipmentId: string, companyId: string, sourceRef: string): Promise<boolean> {
    await shipmentService.requireLive(shipmentId, companyId);
    return shipmentAttachmentRepository.markReplaced(shipmentId, companyId, sourceRef, REPLACED_PREFIX);
  }

  /**
   * In the shipment's document turn: a handed-over document gives way to a newer one (`by`) that is filed with it. It stays,
   * marked, but as no invoice or packing list any more: customs would have to review it too, and it would go out with the
   * paperwork. One customs approved is a manager's to replace, as on the Documents tab. Gone meanwhile, there is nothing to do.
   */
  async setAside(tx: Tx, note: NoteHistory, shipmentId: string, companyId: string, sourceRef: string, by: { fileName: string; documentType: string; from: string }, role: string): Promise<void> {
    const [old] = await shipmentAttachmentRepository.bySourceRefs(shipmentId, companyId, [sourceRef], tx);
    if (!old || old.fileName.startsWith(REPLACED_PREFIX)) return;
    if (old.customsStatus === "approved" && !canManageDocuments(role)) throw APIError.permissionDenied(replaceApprovedRefusal(old.fileName));
    const verdict = isReviewedDocumentType(old.documentType) ? `: ${verdictWords(old, nameIn(await namesOf(old), old.customsReviewedById))}` : "";
    await shipmentAttachmentRepository.setAside(tx, old.id, shipmentId, companyId, REPLACED_PREFIX);
    await note(DOCUMENT_REPLACED_FIELD, `${documentName(old)}${verdict}`, `${documentName(by)}, ${by.from}`);
  }

  /**
   * The bytes of a file for the public content endpoint. Served only with a valid token for
   * this file, and only from the company and live shipment the token and the path name: a
   * deleted shipment's files are no longer handed out, as its documents are no longer listed.
   */
  async getContent(shipmentId: string, id: string, token: string | null): Promise<FileContent | null> {
    const companyId = companyOfContentToken(token, id);
    if (!companyId || !isUuid(id) || !(await shipmentService.isLive(shipmentId, companyId))) return null;
    const row = await shipmentAttachmentRepository.getForShipment(id, shipmentId, companyId);
    if (!row?.storageKey) return null;
    try {
      const buffer = await attachmentBucket.download(row.storageKey);
      return { fileName: row.fileName, fileType: row.fileType, buffer };
    } catch (err) {
      log.warn(err, "attachment file missing from storage", { attachmentId: id });
      return null;
    }
  }

  /**
   * Set the business document type (Invoice, Packing list, …). A regular user (`role` given) can't
   * re-type an approved document: customs approved it as that type, and the shipment's paperwork
   * status reads the approvals per type. Re-typed by a manager, or declined, it waits for review again: the
   * verdict was on what it was then, and the history keeps it. `expected`: the verdict the person saw - one given or
   * taken back meanwhile refuses the change, as it would go without anybody having read it.
   */
  async classify(
    shipmentId: string,
    id: string,
    companyId: string,
    documentType: string,
    userId: string,
    role?: string,
    expected?: AttachmentCustomsStatus,
  ): Promise<AttachmentItem> {
    // A deleted shipment's documents are not shown, so they are not changed either.
    await shipmentService.requireLive(shipmentId, companyId);
    const guarded = role !== undefined && !canManageDocuments(role);
    const seen = await shipmentAttachmentRepository.getForShipment(id, shipmentId, companyId);
    if (!seen) throw APIError.notFound("Attachment not found");
    // A type kept from before the list is no change when it is sent back.
    const unknown = documentType === seen.documentType ? null : documentTypeRefusal(documentType);
    if (unknown) throw APIError.invalidArgument(unknown);
    const names = await namesOf(seen);
    const outcome = await documentTurn(shipmentId, companyId, userId, async (tx, note) => {
      const current = await shipmentAttachmentRepository.getForShipment(id, shipmentId, companyId, tx);
      if (!current) throw APIError.notFound("Attachment not found");
      if (expected !== undefined && current.customsStatus !== expected && current.documentType !== documentType) return { meanwhile: current };
      const judged = current.documentType !== documentType && current.customsStatus !== "";
      const cleared = judged ? { customsStatus: "" as const, customsNote: "", customsReviewedAt: null, customsReviewedById: null } : {};
      const saved = await shipmentAttachmentRepository.updateReview(id, shipmentId, companyId, { documentType, ...cleared }, { unlessApproved: guarded }, tx);
      if (!saved) throw current.customsStatus === "approved" ? APIError.permissionDenied(APPROVED_DOCUMENT_REFUSAL) : APIError.notFound("Attachment not found");
      if (judged) await noteReview(note, current, saved, names);
      return { row: saved };
    });
    if (outcome.meanwhile) throw APIError.aborted(changedMeanwhile(outcome.meanwhile, await namesOf(outcome.meanwhile), "change of its type"));
    return toItem(outcome.row, names);
  }

  /**
   * Customs review. status "" clears the review back to pending; "declined"
   * needs a reason and keeps it, so operations can see what to fix. A regular user (`role` given) leaves an
   * approved document as it is, and does not approve a document they uploaded themselves.
   * `expected`: the verdict the person saw - one somebody else gave meanwhile is not written over.
   */
  async review(
    shipmentId: string,
    id: string,
    companyId: string,
    status: AttachmentCustomsStatus,
    note: string,
    userId: string,
    role?: string,
    expected?: AttachmentCustomsStatus,
  ): Promise<AttachmentItem> {
    await shipmentService.requireLive(shipmentId, companyId);
    const reason = status === "declined" ? note.trim() : "";
    if (status === "declined" && !reason) throw APIError.invalidArgument("Say why the document is declined, so operations can see what to fix");
    if (reason.length > MAX_REASON) throw APIError.invalidArgument(`The reason is too long (at most ${MAX_REASON} characters)`);
    const seen = await shipmentAttachmentRepository.getForShipment(id, shipmentId, companyId);
    if (!seen) throw APIError.notFound("Attachment not found");
    const names = await namesOf(seen, userId);
    // A regular user leaves an approved document as it is: no undoing it, and approving it again
    // would only put their name and a new time on customs' approval (and a new note in the bell).
    const guarded = role !== undefined && !canManageDocuments(role);
    // In the shipment's write turn, so of two verdicts at the same moment the second is given knowing the first.
    const outcome = await documentTurn(shipmentId, companyId, userId, async (tx, history) => {
      const current = await shipmentAttachmentRepository.getForShipment(id, shipmentId, companyId, tx);
      if (!current) throw APIError.notFound("Attachment not found");
      if (guarded) {
        const refusal = documentReviewRefusal(current.customsStatus, status, role);
        if (refusal) throw APIError.permissionDenied(refusal);
      }
      // Already so: the one who said it first, and when, stay on it.
      if (current.customsStatus === status && current.customsNote === reason) return { row: current };
      if (expected !== undefined && current.customsStatus !== expected) return { meanwhile: current };
      if (guarded) {
        // Four eyes: a regular user does not approve their own upload (lib/documentRules).
        const own = ownUploadApprovalRefusal(current, status, userId, role);
        if (own) throw APIError.permissionDenied(own);
      }
      const clear = status === "";
      if (!clear && !isReviewedDocumentType(current.documentType)) {
        throw APIError.failedPrecondition(
          current.documentType ? `Customs does not review a document of the type ${documentTypeLabel(current.documentType)}` : "Choose the document's type first: customs reviews it as that type",
        );
      }
      const row = await shipmentAttachmentRepository.updateReview(
        id,
        shipmentId,
        companyId,
        {
          customsStatus: status,
          customsNote: reason,
          customsReviewedAt: clear ? null : new Date(),
          customsReviewedById: clear ? null : userId,
        },
        { unlessApproved: guarded },
        tx,
      );
      if (!row) throw guarded ? APIError.permissionDenied(APPROVED_DOCUMENT_REFUSAL) : APIError.notFound("Attachment not found");
      await noteReview(history, current, row, names);
      return { row };
    });
    if (outcome.meanwhile) throw APIError.aborted(changedMeanwhile(outcome.meanwhile, await namesOf(outcome.meanwhile), "answer"));
    return toItem(outcome.row, outcome.row.customsReviewedById && !names.has(outcome.row.customsReviewedById) ? await namesOf(outcome.row) : names);
  }

  /**
   * The record goes first, so the list never shows a document whose file is gone; the stored
   * bytes follow (a failure there is only logged: the object may already be gone). One customs had
   * approved leaves a line in the history, and a request to change it ends: there is nothing left to change.
   */
  async delete(shipmentId: string, id: string, companyId: string, userId: string): Promise<void> {
    await shipmentService.requireLive(shipmentId, companyId);
    const row = await shipmentAttachmentRepository.getForShipment(id, shipmentId, companyId);
    if (!row) throw APIError.notFound("Attachment not found");
    // The file goes for good: not the document of a supplier invoice a manager approved, or that is paid.
    const { invoice } = await invoicing._internalSupplierInvoiceOfDocument({ attachmentId: id });
    if (invoice) {
      throw APIError.failedPrecondition(
        `This is the document of supplier invoice ${invoice.invoiceNumber}, which is ${invoice.paid ? "paid" : "approved"}: it stays. ${invoice.paid ? "Take the payment and the approval back" : "Take the approval back"} on Finance → Accounts Payable first`,
      );
    }
    const names = await namesOf(row, userId);
    const closed = await documentTurn(shipmentId, companyId, userId, async (tx, note) => {
      const deleted = await shipmentAttachmentRepository.softDeleteForCompany(id, companyId, tx);
      // A colleague deleted it, or a manager's answer replaced it, meanwhile: a replaced file is kept, so no bytes go here.
      if (!deleted) throw APIError.notFound("Attachment not found");
      if (deleted.customsStatus === "approved") await note(DOCUMENT_DELETED_FIELD, `${documentName(deleted)}: ${verdictWords(deleted, nameIn(names, deleted.customsReviewedById))}`, null);
      const by = names.get(userId) ?? "";
      return documentChangeRequestRepository.closeOfDeleted(tx, id, companyId, {
        decidedById: userId,
        decidedByName: by,
        decidedAt: new Date(),
        comment: selfClosedComment(`Closed by itself: ${by || "a manager"} deleted the document meanwhile`),
      });
    });
    for (const storageKey of [row.storageKey, ...closed.map((request) => request.newStorageKey)].filter(Boolean)) {
      await attachmentBucket
        .remove(storageKey)
        .catch((err: unknown) => log.warn(err, "attachment file could not be removed from storage", { attachmentId: id }));
    }
  }
}

export const attachmentService = new AttachmentService();
