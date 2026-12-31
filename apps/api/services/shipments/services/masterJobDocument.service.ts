import { randomUUID } from "node:crypto";
import log from "encore.dev/log";
import { APIError } from "encore.dev/api";
import type { Tx } from "../db/db";
import { masterJobDocumentRepository } from "../repositories/masterJobDocument.repository";
import { masterJobRepository } from "../repositories/masterJob.repository";
import { shipmentRepository } from "../repositories/shipment.repository";
import { coLoadingSailingRepository } from "../repositories/coLoadingSailing.repository";
import { shipmentAttachmentRepository } from "../repositories/shipmentAttachment.repository";
import { attachmentBucket } from "../storage/attachmentBucket";
import { CANCELLED_STATUS } from "../lib/fieldDefaults";
import { housePapersOf, paperTypes, sharedWithHouses } from "../lib/housePapers";
import { housesDirection, masterJobMode } from "../lib/masterJobKind";
import {
  COMMERCIAL_PAPERWORK,
  houseTransportDocs,
  isMasterBill,
  SHIPMENT_DOCS_TOO_LARGE_AS_READ,
  SHIPMENT_DOCS_ZIP_MAX_BYTES,
  shipmentDocsTooLarge,
  shipmentDocsZip,
  shipmentDocsZipName,
  type ShipmentDocFile,
  type ShipmentDocsDownload,
} from "../lib/shipmentDocsZip";
import type { MasterJobDocumentRecord } from "../schemas/masterJobDocument.schema";
import { masterJobDocumentBucket } from "../storage/masterJobDocumentBucket";
import { canManageDocuments } from "../lib/documentRules";
import { documentTypeRefusal } from "../lib/requiredDocuments";
import { moduleUploader } from "../lib/moduleUploader";
import { uploadType } from "../lib/uploadType";
import { userNames } from "../../../lib/userNames";
import { withSuperadminNames } from "../../../lib/superadminNames";
import { companyOfMasterJobDocumentToken, masterJobDocumentContentUrl } from "../lib/contentToken";
import { iso } from "../../../lib/db/serialize";
import { isUuid } from "../../../lib/uuid";
import type { FileContent } from "../../../lib/fileContent";
import type { MasterJobDocumentItem, MasterJobDocumentsZip, MasterJobHousePapers, ShipmentMasterJobPapers } from "../interfaces/interfaces";

// A master job's Documents tab: its own files, kept apart from the shipments' documents (their own
// table and bucket), so linking or unlinking a house never moves one. The rules are the shipments'
// (owner decision, 6 Nov 2026): anyone in the company adds a document, only a manager, an admin or a
// superadmin deletes one.

/**
 * A document as the API shows it: who added it by name (the e-mail for a user with none), as a shipment's
 * Documents tab names its uploaders (mock test of 21 Nov; review of system-22), a download link, no storage key.
 */
function toItem(row: MasterJobDocumentRecord, names: Map<string, string>): MasterJobDocumentItem {
  return {
    id: row.id,
    masterJobId: row.masterJobId,
    fileName: row.fileName,
    fileSize: row.fileSize,
    fileType: row.fileType,
    contentUrl: masterJobDocumentContentUrl(row.masterJobId, row.id, row.companyId),
    createdAt: iso(row.createdAt),
    documentType: row.documentType,
    uploadedByName: (row.uploadedById && names.get(row.uploadedById)) || moduleUploader(row.sourceRef) || "Unknown",
  };
}

export interface NewMasterJobDocument {
  fileName: string;
  fileType: string;
  contentBase64: string;
  documentType: string;
}

const NOT_FOUND = "Document not found";

type LinkedHouse = { freightMode: string | null; tradeDirection: string | null; status: string | null };

/**
 * The transport document of the master job's shipments. One with no Freight Mode goes by the one mode of its houses (n31):
 * air houses send their AWBs, not B/Ls. A cancelled house goes nowhere, so its mode never decides (masterJobMode).
 */
const transportDocsOf = (masterJob: { freightMode: string; tradeDirection: string }, linked: readonly LinkedHouse[]): ShipmentDocsDownload =>
  houseTransportDocs(masterJobMode(masterJob.freightMode, linked), masterJob.tradeDirection.trim() || housesDirection(linked));

/**
 * The bytes of a file sent as base64, or null when it is not that. Buffer.from skips what is no base64 (and
 * reads a "data:…;base64," prefix as content), which would store a file nobody can open: whole base64 comes
 * in fours, and each four gives three bytes, less the padding.
 */
function bytesOfBase64(content: string): Buffer | null {
  const padding = content.endsWith("==") ? 2 : content.endsWith("=") ? 1 : 0;
  const bytes = Buffer.from(content, "base64");
  return content.length % 4 === 0 && bytes.length === (content.length / 4) * 3 - padding ? bytes : null;
}

class MasterJobDocumentService {
  async list(masterJobId: string, companyId: string): Promise<MasterJobDocumentItem[]> {
    await this.requireMasterJob(masterJobId, companyId);
    const [rows, names] = await Promise.all([
      masterJobDocumentRepository.listByMasterJobId(masterJobId, companyId),
      userNames(),
    ]);
    const everybody = await withSuperadminNames(names, rows.map((r) => r.uploadedById));
    return rows.map((r) => toItem(r, everybody));
  }

  /** Stores the bytes, then the record; when the record can't be written, the stored bytes go again. */
  async create(masterJobId: string, companyId: string, file: NewMasterJobDocument, uploadedById: string): Promise<MasterJobDocumentItem> {
    await this.requireMasterJob(masterJobId, companyId);
    // Every document comes with its file and its type, so nothing in the list is unfiled.
    const bytes = bytesOfBase64(file.contentBase64);
    if (!bytes) throw APIError.invalidArgument("The file's content is damaged (it is not valid base64): it was not saved");
    if (bytes.length === 0) throw APIError.invalidArgument("The file is empty");
    const documentType = file.documentType.trim();
    if (!documentType) throw APIError.invalidArgument("Choose the document type");
    const unknown = documentTypeRefusal(documentType);
    if (unknown) throw APIError.invalidArgument(unknown);
    const storageKey = `${masterJobId}/${randomUUID()}`;
    await masterJobDocumentBucket.upload(storageKey, bytes, { contentType: uploadType(file.fileType) });
    try {
      const row = await masterJobDocumentRepository.addToLive(companyId, {
        masterJobId,
        fileName: file.fileName,
        // The size of what was stored, not what the browser said.
        fileSize: bytes.length,
        fileType: file.fileType,
        storageKey,
        documentType,
        uploadedById,
      });
      if (!row) throw APIError.notFound("Master job not found");
      return toItem(row, await withSuperadminNames(await userNames(), [row.uploadedById]));
    } catch (err) {
      await masterJobDocumentBucket
        .remove(storageKey)
        .catch((removeErr: unknown) => log.warn(removeErr, "a master job document's bytes were left after a failed save", { storageKey }));
      throw err;
    }
  }

  /**
   * A file handed over with a decision (a handling agent's, accepted): stored together with it or not at all. `decide` runs in
   * the same transaction and throws to refuse; the bytes go again then.
   */
  async addWith(masterJobId: string, companyId: string, file: { fileName: string; fileType: string; bytes: Buffer; documentType: string; sourceRef: string }, decide: (tx: Tx) => Promise<void>): Promise<void> {
    const { bytes, ...of } = file;
    const storageKey = `${masterJobId}/${randomUUID()}`;
    await masterJobDocumentBucket.upload(storageKey, bytes, { contentType: uploadType(file.fileType) });
    try {
      const row = await masterJobDocumentRepository.addToLive(companyId, { masterJobId, ...of, fileSize: bytes.length, storageKey, uploadedById: null }, decide);
      if (!row) throw APIError.notFound("Master job not found");
    } catch (err) {
      await masterJobDocumentBucket
        .remove(storageKey)
        .catch((removeErr: unknown) => log.warn(removeErr, "a master job document's bytes were left after a failed save", { storageKey }));
      throw err;
    }
  }

  /**
   * The bytes of a document for the public content endpoint. Served only with a valid token for
   * this document, and only from the company and master job the token and the path name.
   */
  async getContent(masterJobId: string, id: string, token: string | null): Promise<FileContent | null> {
    const companyId = companyOfMasterJobDocumentToken(token, id);
    if (!companyId || !isUuid(masterJobId) || !isUuid(id)) return null;
    const row = await masterJobDocumentRepository.getForMasterJob(id, masterJobId, companyId);
    if (!row?.storageKey) return null;
    try {
      const buffer = await masterJobDocumentBucket.download(row.storageKey);
      return { fileName: row.fileName, fileType: row.fileType, buffer };
    } catch (err) {
      log.warn(err, "master job document file missing from storage", { documentId: id });
      return null;
    }
  }

  /**
   * Only a manager, an admin or a superadmin deletes a document. The record goes first, so the list
   * never shows a document whose file is gone; the stored bytes follow (a failure there is only logged).
   */
  async delete(masterJobId: string, id: string, companyId: string, role: string): Promise<void> {
    if (!canManageDocuments(role)) throw APIError.permissionDenied("Only a manager can delete a document");
    if (!isUuid(masterJobId) || !isUuid(id)) throw APIError.notFound(NOT_FOUND);
    const row = await masterJobDocumentRepository.getForMasterJob(id, masterJobId, companyId);
    if (!row) throw APIError.notFound(NOT_FOUND);
    await masterJobDocumentRepository.softDeleteForCompany(id, companyId);
    if (row.storageKey) {
      await masterJobDocumentBucket
        .remove(row.storageKey)
        .catch((err: unknown) => log.warn(err, "master job document file could not be removed from storage", { documentId: id }));
    }
  }

  // The master job, in the caller's company. An id that is not one is not found either (it never reaches SQL).
  /**
   * The house transport documents of the master job's linked shipments in one ZIP: their Bills of
   * Lading (typed "Bill of Lading" on their Documents tabs), by air their AWBs (filed the same way),
   * by road their CMRs ("CMR / POD") - lib/shipmentDocsZip houseTransportDocs.
   */
  async houseBols(masterJobId: string, companyId: string): Promise<MasterJobDocumentsZip> {
    const masterJob = await this.masterJobOf(masterJobId, companyId);
    return this.shipmentDocs(masterJob, companyId, (linked) => transportDocsOf(masterJob, linked));
  }

  /** The linked shipments' commercial paperwork (Commercial Invoices and packing lists) in one ZIP, a folder per shipment. */
  async commercialPaperwork(masterJobId: string, companyId: string): Promise<MasterJobDocumentsZip> {
    return this.shipmentDocs(await this.masterJobOf(masterJobId, companyId), companyId, COMMERCIAL_PAPERWORK);
  }

  /** Which papers each linked shipment has, and which are missing (Council Outlay 17, H2). */
  async housePapers(masterJobId: string, companyId: string): Promise<MasterJobHousePapers[]> {
    const masterJob = await this.masterJobOf(masterJobId, companyId);
    const linked = await shipmentRepository.findByMasterJobId(masterJob.id, companyId);
    const bill = transportDocsOf(masterJob, linked);
    const files = await shipmentAttachmentRepository.listByShipmentIdsOfTypes(linked.map((s) => s.id), companyId, paperTypes(bill));
    return linked.map((s) => ({ shipmentId: s.id, ...housePapersOf(s, files.filter((f) => f.shipmentId === s.id), bill, masterJob.masterBolNumber) }));
  }

  /** The booking and the Master B/L of the master job a shipment is on, for its Documents tab (H5): shown there, never copied. */
  async papersForShipment(shipmentId: string, companyId: string): Promise<ShipmentMasterJobPapers> {
    const shipment = isUuid(shipmentId) ? await shipmentRepository.getByIdForCompany(shipmentId, companyId) : null;
    if (!shipment) throw APIError.notFound("Shipment not found");
    const masterJob = shipment.masterJobId ? await masterJobRepository.getByIdForCompany(shipment.masterJobId, companyId) : null;
    if (!masterJob || (await coLoadingSailingRepository.leftBehindOf(masterJob.id, companyId)).has(shipment.id)) return { masterJobId: null, mczNumber: "", documents: [] };
    const documents = await this.list(masterJob.id, companyId);
    return { masterJobId: masterJob.id, mczNumber: masterJob.mczNumber, documents: documents.filter((d) => sharedWithHouses(d, masterJob.masterBolNumber)) };
  }

  private async masterJobOf(masterJobId: string, companyId: string): Promise<{ id: string; mczNumber: string; freightMode: string; tradeDirection: string; masterBolNumber: string }> {
    const masterJob = isUuid(masterJobId) ? await masterJobRepository.getByIdForCompany(masterJobId, companyId) : null;
    if (!masterJob) throw APIError.notFound("Master job not found");
    return masterJob;
  }

  /**
   * The linked shipments' files of the download's types in one ZIP, by job number and each one's
   * files oldest first, with the shipments that have none. A deleted shipment is no longer linked,
   * so its files are not in it; a cancelled one's are left out, and so are commercial paperwork
   * customs declined and a Master B/L among the House BLs - all named in `leftOut`. Refused when
   * the files come to more than one download holds (lib/shipmentDocsZip SHIPMENT_DOCS_ZIP_MAX_BYTES).
   */
  private async shipmentDocs(
    masterJob: { id: string; mczNumber: string; masterBolNumber: string },
    companyId: string,
    downloadOf: ShipmentDocsDownload | ((linked: readonly LinkedHouse[]) => ShipmentDocsDownload),
  ): Promise<MasterJobDocumentsZip> {
    const linked = (await shipmentRepository.findByMasterJobId(masterJob.id, companyId)).sort((a, b) => a.jobNumber.localeCompare(b.jobNumber));
    const download = typeof downloadOf === "function" ? downloadOf(linked) : downloadOf;
    // A cancelled house goes nowhere: its papers are not sent on with the others.
    const cancelled = linked.filter((s) => s.status === CANCELLED_STATUS);
    const shipments = linked.filter((s) => s.status !== CANCELLED_STATUS);
    const leftOut = cancelled.map((s) => `${s.jobNumber} (cancelled)`);
    const jobNumberOf = new Map(shipments.map((s) => [s.id, s.jobNumber]));
    const listed = await shipmentAttachmentRepository.listByShipmentIdsOfTypes(shipments.map((s) => s.id), companyId, download.types);
    // In the order of the shipments, each one's files oldest first.
    const order = new Map(shipments.map((s, i) => [s.id, i]));
    listed.sort((a, b) => (order.get(a.shipmentId) ?? 0) - (order.get(b.shipmentId) ?? 0));
    // A commercial invoice or packing list customs declined is not the one to send on.
    // Nor is the Master B/L filed on a house, which is not for the house's customer.
    const whyLeftOut = (r: (typeof listed)[number]): string => {
      if (download.leavesOutDeclined && r.customsStatus === "declined") return "declined by customs";
      return download.leavesOutMaster && isMasterBill(r.fileName, masterJob.masterBolNumber) ? download.leavesOutMaster : "";
    };
    const rows = listed.filter((r) => !whyLeftOut(r));
    for (const r of listed.filter(whyLeftOut)) leftOut.push(`${jobNumberOf.get(r.shipmentId) ?? ""} - ${r.fileName} (${whyLeftOut(r)})`);

    // Refused before anything is downloaded when the stored sizes already come to more than one
    // download holds; a file stored with no size is counted as it comes down, stopping there.
    const tooLarge = shipmentDocsTooLarge(rows.reduce((sum, r) => sum + (r.fileSize || 0), 0));
    if (tooLarge) throw APIError.failedPrecondition(tooLarge);

    const files: ShipmentDocFile[] = [];
    const unreadable: string[] = [];
    let downloaded = 0;
    for (const row of rows) {
      const jobNumber = jobNumberOf.get(row.shipmentId) ?? "";
      let bytes: Buffer;
      try {
        if (!row.storageKey) throw new Error("no storage key");
        bytes = await attachmentBucket.download(row.storageKey);
      } catch (err) {
        log.warn(err, "shipment document missing from storage", { attachmentId: row.id });
        unreadable.push(`${jobNumber} - ${row.fileName}`);
        continue;
      }
      downloaded += bytes.length;
      if (downloaded > SHIPMENT_DOCS_ZIP_MAX_BYTES) {
        throw APIError.failedPrecondition(SHIPMENT_DOCS_TOO_LARGE_AS_READ);
      }
      files.push({ jobNumber, fileName: row.fileName, bytes });
    }

    // A house whose only such files customs declined has none to send: it is named here too.
    const withFiles = new Set(rows.map((r) => r.shipmentId));
    return {
      file: files.length
        ? {
            fileName: shipmentDocsZipName(masterJob.mczNumber, download),
            contentType: "application/zip",
            fileBase64: shipmentDocsZip(files, download.layout).toString("base64"),
          }
        : null,
      fileCount: files.length,
      withoutFiles: shipments.filter((s) => !withFiles.has(s.id)).map((s) => s.jobNumber),
      unreadable,
      leftOut,
    };
  }

  private async requireMasterJob(masterJobId: string, companyId: string): Promise<void> {
    if (!isUuid(masterJobId) || !(await masterJobRepository.getByIdForCompany(masterJobId, companyId))) {
      throw APIError.notFound("Master job not found");
    }
  }
}

export const masterJobDocumentService = new MasterJobDocumentService();
