import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { and, eq, isNull } from "drizzle-orm";

vi.mock("~encore/clients", () => ({ auth: { usersList: async () => ({ users: [] }), userLookup: async () => ({ users: [] }) }, customers: {}, invoicing: { _internalSupplierInvoiceOfDocument: async () => ({ invoice: null }), openInvoiceCount: async () => ({ count: 0 }), _internalPaidSupplierInvoices: async () => ({ invoiceNumbers: [], approvedNumbers: [] }) }, quotes: {}, warehouse: { _internalPickupPlates: async () => ({ jobs: [] }) } }));
vi.mock("../../topics", () => ({ shipmentDeleted: { publish: vi.fn() }, shipmentPartiesChanged: { publish: vi.fn() } }));
vi.mock("../../../../lib/outbox/serviceIdentity", () => ({ serviceActor: async () => ({ userID: "svc" }) }));

import { db } from "../../db/db";
import { shipmentTable } from "../../schemas/shipment.schema";
import { shipmentAttachmentTable } from "../../schemas/shipmentAttachment.schema";
import { documentChangeRequestTable } from "../../schemas/documentChangeRequest.schema";
import { customsOfficeRequestTable } from "../../schemas/customsOfficeRequest.schema";
import { DocumentNoLongerApproved, documentChangeRequestRepository as requests } from "../../repositories/documentChangeRequest.repository";
import { customsOfficeRequestRepository } from "../../repositories/customsOfficeRequest.repository";
import { shipmentAttachmentRepository } from "../../repositories/shipmentAttachment.repository";
import { shipmentAuditTable } from "../../schemas/shipmentAudit.schema";
import { attachmentBucket } from "../../storage/attachmentBucket";
import { attachmentService } from "../../services/attachment.service";
import { documentChangeRequestService } from "../../services/documentChangeRequest.service";
import { shipmentService } from "../../services/shipment.service";

// The SQL the document and customs office requests rely on, against the shipments database:
// one waiting request per document, an answer given once, the approval's swap in one transaction,
// and an approved document left alone by a regular user's write. Runs only under `encore test`
// (SHIPMENTS_DB_TESTS=1 encore test services/shipments/tests/db).

const USER = randomUUID();
let jobs = 600;

async function approvedDocument() {
  const companyId = randomUUID();
  const [shipment] = await db.insert(shipmentTable).values({ companyId, jobNumber: `CZ${jobs++}`, tradeDirection: "Import", freightMode: "Sea Freight" }).returning();
  const [doc] = await db
    .insert(shipmentAttachmentTable)
    .values({ companyId, shipmentId: shipment!.id, fileName: "old.pdf", storageKey: "old-key", documentType: "Invoice", customsStatus: "approved" })
    .returning();
  const request = await requests.create({
    companyId,
    shipmentId: shipment!.id,
    attachmentId: doc!.id,
    fileName: "old.pdf",
    documentType: "Invoice",
    newFileName: "new.pdf",
    newStorageKey: "new-key",
    reason: "Wrong invoice",
    requestedById: USER,
  });
  return { companyId, shipmentId: shipment!.id, docId: doc!.id, requestId: request!.id };
}

const decision = () => ({ decidedById: USER, decidedByName: "Jana", decidedAt: new Date(), comment: "" });
const replacement = { fileName: "new.pdf", fileSize: 3, fileType: "application/pdf", storageKey: "new-key", documentType: "Invoice", uploadedById: USER };
const liveDocs = (shipmentId: string) =>
  db.select().from(shipmentAttachmentTable).where(and(eq(shipmentAttachmentTable.shipmentId, shipmentId), isNull(shipmentAttachmentTable.deletedAt)));
const statusOf = async (id: string) => (await db.select().from(documentChangeRequestTable).where(eq(documentChangeRequestTable.id, id)))[0]!.status;

describe("a request to change an approved document", () => {
  it("waits once per document", async () => {
    const { companyId, shipmentId, docId } = await approvedDocument();
    const second = await requests.create({ companyId, shipmentId, attachmentId: docId, fileName: "old.pdf", newFileName: "b.pdf", newStorageKey: "b", reason: "Again", requestedById: USER });
    expect(second).toBeNull();
  });

  it("approved, swaps the documents in one turn: the new one at pending, the old one out of the lists", async () => {
    const { companyId, shipmentId, docId, requestId } = await approvedDocument();
    const row = await requests.approveWithSwap(requestId, companyId, decision(), { attachmentId: docId, shipmentId }, replacement);
    expect(row?.status).toBe("approved");
    const docs = await liveDocs(shipmentId);
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({ fileName: "new.pdf", storageKey: "new-key", customsStatus: "", documentType: "Invoice", companyId });
  });

  it("is answered once: a second approval or a rejection after it writes nothing", async () => {
    const { companyId, shipmentId, docId, requestId } = await approvedDocument();
    await requests.approveWithSwap(requestId, companyId, decision(), { attachmentId: docId, shipmentId }, replacement);
    await expect(requests.approveWithSwap(requestId, companyId, decision(), { attachmentId: docId, shipmentId }, replacement)).resolves.toBeNull();
    await expect(requests.answer(requestId, companyId, { status: "rejected", ...decision() })).resolves.toBeNull();
    expect(await liveDocs(shipmentId)).toHaveLength(1);
    expect(await statusOf(requestId)).toBe("approved");
  });

  it("leaves everything as it was when the document stopped being approved meanwhile", async () => {
    const { companyId, shipmentId, docId, requestId } = await approvedDocument();
    await db.update(shipmentAttachmentTable).set({ customsStatus: "declined" }).where(eq(shipmentAttachmentTable.id, docId));
    await expect(requests.approveWithSwap(requestId, companyId, decision(), { attachmentId: docId, shipmentId }, replacement)).rejects.toBeInstanceOf(DocumentNoLongerApproved);
    expect(await statusOf(requestId)).toBe("pending");
    const docs = await liveDocs(shipmentId);
    expect(docs.map((d) => d.id)).toEqual([docId]);
  });

  it("is never another company's to answer", async () => {
    const { shipmentId, docId, requestId } = await approvedDocument();
    await expect(requests.approveWithSwap(requestId, randomUUID(), decision(), { attachmentId: docId, shipmentId }, replacement)).resolves.toBeNull();
    expect(await statusOf(requestId)).toBe("pending");
  });

  it("refuses a status outside pending, approved and rejected", async () => {
    const { companyId, requestId } = await approvedDocument();
    await expect(db.update(documentChangeRequestTable).set({ status: "maybe" as "pending" }).where(eq(documentChangeRequestTable.id, requestId))).rejects.toThrow();
    await expect(
      db.insert(customsOfficeRequestTable).values({ companyId, shipmentId: randomUUID(), fromOffice: "a", toOffice: "b", reason: "x", requestedById: USER }),
    ).rejects.toThrow();
  });
});

describe("an approved document under a regular user's write", () => {
  it("keeps its type and its review", async () => {
    const { companyId, shipmentId, docId } = await approvedDocument();
    await expect(shipmentAttachmentRepository.updateReview(docId, shipmentId, companyId, { documentType: "Other" }, { unlessApproved: true })).resolves.toBeNull();
    await expect(shipmentAttachmentRepository.updateReview(docId, shipmentId, companyId, { customsStatus: "" }, { unlessApproved: true })).resolves.toBeNull();
    const [doc] = await db.select().from(shipmentAttachmentTable).where(eq(shipmentAttachmentTable.id, docId));
    expect(doc).toMatchObject({ documentType: "Invoice", customsStatus: "approved" });
    // A manager's write (no guard) still goes through.
    await expect(shipmentAttachmentRepository.updateReview(docId, shipmentId, companyId, { documentType: "Other" })).resolves.toMatchObject({ documentType: "Other" });
  });
});

describe("a request to change a Customs Office", () => {
  it("waits once per shipment and is answered once", async () => {
    const { companyId, shipmentId } = await approvedDocument();
    const ask = () => customsOfficeRequestRepository.create({ companyId, shipmentId, fromOffice: "CZ510000 A", toOffice: "CZ520000 B", reason: "Moved", requestedById: USER });
    const first = await ask();
    expect(first).not.toBeNull();
    await expect(ask()).resolves.toBeNull();
    const answer = { decidedById: USER, decidedByName: "Jana", decidedAt: new Date(), comment: "" };
    await expect(customsOfficeRequestRepository.answer(first!.id, companyId, { status: "approved", ...answer })).resolves.toMatchObject({ status: "approved" });
    await expect(customsOfficeRequestRepository.answer(first!.id, companyId, { status: "rejected", ...answer, comment: "No" })).resolves.toBeNull();
  });
});

describe("what happens to a customs document, in the job's History", () => {
  const history = async (shipmentId: string) =>
    (await db.select().from(shipmentAuditTable).where(eq(shipmentAuditTable.shipmentId, shipmentId))).map((l) => [l.field, l.oldValue, l.newValue]);
  /** A released job with both papers approved. */
  async function released() {
    const made = await approvedDocument();
    await db.insert(shipmentAttachmentTable).values({ companyId: made.companyId, shipmentId: made.shipmentId, fileName: "pl.pdf", documentType: "Packing list", customsStatus: "approved" });
    await db.update(shipmentTable).set({ customsStatus: "Customs Cleared/Released" }).where(eq(shipmentTable.id, made.shipmentId));
    return made;
  }

  it("keeps a verdict taken back and the customs status that fell with it", async () => {
    const { companyId, shipmentId, docId } = await released();
    await attachmentService.review(shipmentId, docId, companyId, "", "", USER, "manager", "approved");
    const lines = await history(shipmentId);
    expect(lines).toHaveLength(2);
    expect(lines).toContainEqual(["documentReview", "old.pdf (Commercial Invoice): approved", "old.pdf (Commercial Invoice): waiting for review"]);
    expect(lines).toContainEqual(["customsStatusByDocuments", "Customs Cleared/Released", "Paperwork Verification Pending"]);
  });

  it("keeps the swap of an approved file, written with it", async () => {
    const { companyId, shipmentId, requestId } = await released();
    await documentChangeRequestService.decide({ userID: USER, companyID: companyId, role: "manager" }, requestId, { approve: true });
    expect((await liveDocs(shipmentId)).map((d) => d.fileName).sort()).toEqual(["new.pdf", "pl.pdf"]);
    expect((await history(shipmentId)).map((l) => l[0]).sort()).toEqual(["customsStatusByDocuments", "documentReplaced"]);
  });

  it("keeps a deleted approved file, and ends the request that waited for it", async () => {
    vi.spyOn(attachmentBucket, "remove").mockResolvedValue(undefined);
    const { companyId, shipmentId, docId, requestId } = await released();
    await attachmentService.delete(shipmentId, docId, companyId, USER);
    expect((await history(shipmentId)).map((l) => [l[0], l[2]])).toEqual(expect.arrayContaining([["documentDeleted", null], ["customsStatusByDocuments", "Waiting For Commercial Paperwork"]]));
    expect(await statusOf(requestId)).toBe("rejected");
    expect(await requests.decidedSince(companyId, new Date(0), 10)).toEqual([]);
  });

  it("takes one of two verdicts given at the same moment, and tells the other", async () => {
    const { companyId, shipmentId, docId } = await approvedDocument();
    await db.update(shipmentAttachmentTable).set({ customsStatus: "" }).where(eq(shipmentAttachmentTable.id, docId));
    const outcomes = await Promise.allSettled([
      attachmentService.review(shipmentId, docId, companyId, "approved", "", USER, "manager", ""),
      attachmentService.review(shipmentId, docId, companyId, "declined", "Blurred", randomUUID(), "manager", ""),
    ]);
    expect(outcomes.map((o) => o.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((await history(shipmentId)).filter((l) => l[0] === "documentReview")).toHaveLength(1);
  });
});

describe("a request overtaken by a change on the shipment (CU30 #25)", () => {
  const FROM = "CZ521060 Oddělení CÚ celní Ruzyně, Praha 6";
  const TO = "CZ100000 Celní úřad v Brně, Brno";
  const THIRD = "CZ200000 Celní úřad v Liberci, Liberec";
  const after = async (office: string) => {
    const { companyId, shipmentId } = await approvedDocument();
    await db.update(shipmentTable).set({ customsProcedure: "T1", customsOffice: FROM }).where(eq(shipmentTable.id, shipmentId));
    const asked = await customsOfficeRequestRepository.create({ companyId, shipmentId, fromOffice: FROM, toOffice: TO, reason: "Moved", requestedById: USER });
    await shipmentService.update(shipmentId, companyId, { customsOffice: office }, USER, "manager");
    return (await db.select().from(customsOfficeRequestTable).where(eq(customsOfficeRequestTable.id, asked!.id)))[0]!;
  };

  it("ends granted when it is the office asked for, else closed with why", async () => {
    expect(await after(TO)).toMatchObject({ status: "approved", decidedById: USER });
    const closed = await after(THIRD);
    expect(closed).toMatchObject({ status: "rejected", comment: expect.stringContaining(THIRD) });
    // No manager's decision either way: the audit line and the approval rate leave it out.
    expect(await customsOfficeRequestRepository.decidedSince(closed.companyId, new Date(0), 10)).toEqual([]);
  });
});

describe("the managers' list of requests (CU30 #100)", () => {
  it("shows what waits however many were answered since", async () => {
    const { companyId, shipmentId, docId, requestId } = await approvedDocument();
    await db.insert(documentChangeRequestTable).values(
      Array.from({ length: 3 }, () => ({ companyId, shipmentId, attachmentId: docId, fileName: "a", newFileName: "b", newStorageKey: "k", reason: "x", requestedById: USER, status: "approved" as const, decidedAt: new Date() })),
    );
    const listed = await requests.listForManagers(companyId, new Date(Date.now() - 86_400_000), 2);
    expect(listed.map((r) => r.status)).toEqual(["pending", "approved", "approved"]);
    expect(listed[0]!.id).toBe(requestId);
  });
});

describe("a file Trucking handed over and then replaced (Owl Council 3, T5)", () => {
  it("is named replaced once, only that one, and the new file stays as it came", async () => {
    const companyId = randomUUID();
    const [shipment] = await db.insert(shipmentTable).values({ companyId, jobNumber: `CZ${jobs++}`, tradeDirection: "Import", freightMode: "Road Freight" }).returning();
    const shipmentId = shipment!.id;
    await db.insert(shipmentAttachmentTable).values([
      { companyId, shipmentId, fileName: "pod.jpg", storageKey: "k1", documentType: "CMR / POD", sourceRef: "trucking:old" },
      { companyId, shipmentId, fileName: "pod2.pdf", storageKey: "k2", documentType: "CMR / POD", sourceRef: "trucking:new" },
    ]);
    expect(await shipmentAttachmentRepository.markReplaced(shipmentId, companyId, "trucking:old", "REPLACED – ")).toBe(true);
    expect(await shipmentAttachmentRepository.markReplaced(shipmentId, companyId, "trucking:old", "REPLACED – ")).toBe(false);
    expect(await shipmentAttachmentRepository.markReplaced(shipmentId, randomUUID(), "trucking:new", "REPLACED – ")).toBe(false);
    const names = (await liveDocs(shipmentId)).map((d) => d.fileName).sort();
    expect(names).toEqual(["REPLACED – pod.jpg", "pod2.pdf"]);
  });
});
