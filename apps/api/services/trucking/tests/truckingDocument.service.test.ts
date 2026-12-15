import { beforeEach, describe, expect, it, vi } from "vitest";

// Consignment documents against the in-memory repositories (truckingFakes): one POD per
// consignment, replaced only by a manager with a reason; a refused save leaves no file behind.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/clients", () => ({ customers: {}, shipments: {}, quotes: {}, holidays: {} }));
vi.mock("../db/db", async () => (await import("./truckingFakes")).dbModule);
vi.mock("../repositories/consignment.repository", async (orig) => ({
  ...(await orig<object>()),
  consignmentRepository: (await import("./truckingFakes")).consignmentRepository,
}));
vi.mock("../repositories/trip.repository", async () => ({ tripRepository: (await import("./truckingFakes")).tripRepository }));
vi.mock("../repositories/leg.repository", async () => ({ legRepository: (await import("./truckingFakes")).legRepository }));
vi.mock("../repositories/truckingDocument.repository", async () => ({ truckingDocumentRepository: (await import("./truckingFakes")).truckingDocumentRepository }));
vi.mock("../repositories/event.repository", async () => (await import("./truckingFakes")).eventModule);
vi.mock("../storage/documentBucket", () => ({ truckingDocumentBucket: { upload: vi.fn(async () => undefined), remove: vi.fn(async () => undefined), download: vi.fn() } }));
vi.mock("../lib/users", () => ({ userName: vi.fn(async () => "Jana Nováková") }));
vi.mock("../repositories/exception.repository", async () => ({ exceptionRepository: (await import("./truckingFakes")).exceptionRepository }));
vi.mock("../repositories/truckingOutbox.repository", async () => ({ truckingOutboxRepository: (await import("./truckingFakes")).truckingOutboxRepository }));
vi.mock("../services/truckingOutbox.service", () => ({ deliverDue: vi.fn(async () => ({ sent: 0, retry: 0, failed: 0 })), addUnsentReasons: vi.fn(async (_c: string, items: unknown[]) => items) }));

import { truckingDocumentService } from "../services/truckingDocument.service";
import { consignmentRepository } from "../repositories/consignment.repository";
import { truckingDocumentBucket } from "../storage/documentBucket";
import { COMPANY, CUSTOMER, SHIPMENT, TX, eventsOf, load, manager, outboxOf, resetStore, stop, store, user } from "./truckingFakes";

const PDF = Buffer.from("%PDF-1.7\n%…").toString("base64");
// Another file: a replacement is never the file it replaces (Test Council S9-11; the tests replaced a POD by the same bytes before).
const SCAN = Buffer.from("%PDF-1.7\n%scan").toString("base64");
const THIRD = Buffer.from("%PDF-1.7\n%third").toString("base64");

async function consignment() {
  return consignmentRepository.insert(TX as never, {
    companyId: COMPANY,
    ref: "TCZ2026000009",
    shipmentId: SHIPMENT,
    jobNumber: "CZ00000042",
    customerId: CUSTOMER,
    customerName: "Alfa",
    status: "DELIVERED",
    pickupDate: "2026-10-16",
    pickup: { ...stop(), id: "s1", kind: "PICKUP", actualArrival: null, actualDeparture: null },
    delivery: { ...stop(), id: "s2", kind: "DELIVERY", actualArrival: null, actualDeparture: null },
    load: load(),
    sell: { source: "TARIFF", total: 12000, currency: "CZK" } as never,
    sellCzk: 12000,
  });
}

beforeEach(() => {
  resetStore();
  vi.clearAllMocks();
});

describe("one POD per consignment (decision 13)", () => {
  it("refuses a user's second POD before storing anything; other documents are added freely", async () => {
    const c = await consignment();
    await truckingDocumentService.upload(user, c.id, { kind: "POD", fileName: "pod.pdf", fileBase64: PDF });
    vi.mocked(truckingDocumentBucket.upload).mockClear();
    await expect(truckingDocumentService.upload(user, c.id, { kind: "POD", fileName: "pod2.pdf", fileBase64: PDF })).rejects.toMatchObject({
      code: "failed_precondition",
      // The refusal points at the manager's "Replace POD…" on the Documents tab (T5a).
      message: "This consignment already has a POD. A manager replaces it with „Replace POD…“ on the Documents tab.",
    });
    expect(truckingDocumentBucket.upload).not.toHaveBeenCalled();
    await truckingDocumentService.upload(user, c.id, { kind: "CMR", fileName: "cmr.pdf", fileBase64: PDF });
    expect(store.documents.map((d) => d.kind)).toEqual(["POD", "CMR"]);
  });

  it("refuses a POD on a cancelled consignment, which moved no goods; other documents are still filed (TRC-0633)", async () => {
    const c = await consignment();
    Object.assign(store.consignments.find((x) => x.id === c.id)!, { status: "CANCELLED", cancelledAt: new Date() });
    await expect(truckingDocumentService.upload(user, c.id, { kind: "POD", fileName: "pod.pdf", fileBase64: PDF })).rejects.toMatchObject({ code: "failed_precondition" });
    expect(truckingDocumentBucket.upload).not.toHaveBeenCalled();
    await truckingDocumentService.upload(user, c.id, { kind: "OTHER", fileName: "note.pdf", fileBase64: PDF });
    expect(store.documents.map((d) => d.kind)).toEqual(["OTHER"]);
  });

  it("the history names the document in words, not its kind's code (T9)", async () => {
    const c = await consignment();
    await truckingDocumentService.upload(user, c.id, { kind: "ADR_DOCUMENT", fileName: "adr.pdf", fileBase64: PDF });
    await truckingDocumentService.upload(user, c.id, { kind: "DELIVERY_NOTE", fileName: "dl.pdf", fileBase64: SCAN });
    expect(eventsOf("document_uploaded").map((e) => (e.payload as { summary: string }).summary)).toEqual([
      "ADR transport document uploaded: adr.pdf",
      "Delivery note uploaded: dl.pdf",
    ]);
  });

  it("a manager replaces the POD with a reason: the old one leaves the list, the event names both", async () => {
    const c = await consignment();
    const pod = await truckingDocumentService.upload(user, c.id, { kind: "POD", fileName: "blurry.jpg", fileBase64: PDF });
    await expect(truckingDocumentService.replacePod(user, pod.id, { fileName: "pod.pdf", fileBase64: SCAN, reason: "unreadable" })).rejects.toMatchObject({ code: "permission_denied" });
    await expect(truckingDocumentService.replacePod(manager, pod.id, { fileName: "pod.pdf", fileBase64: SCAN, reason: "" })).rejects.toMatchObject({ code: "invalid_argument" });
    const replaced = await truckingDocumentService.replacePod(manager, pod.id, { fileName: "pod.pdf", fileBase64: SCAN, reason: "first photo unreadable" });
    expect((await truckingDocumentService.list(user, c.id)).map((d) => [d.kind, d.fileName])).toEqual([["POD", "pod.pdf"]]);
    expect(eventsOf("document_replaced")[0]).toMatchObject({
      consignmentId: c.id,
      byName: "Jana Nováková",
      payload: expect.objectContaining({ reason: "first photo unreadable", facts: expect.objectContaining({ documentId: replaced.id, replacedDocumentId: pod.id }) }),
    });
    // The replaced POD cannot be replaced again; the new one can.
    await expect(truckingDocumentService.replacePod(manager, pod.id, { fileName: "x.pdf", fileBase64: SCAN, reason: "again" })).rejects.toMatchObject({ code: "not_found" });
  });

  it("a POD replaced after it went to the job goes there too, naming the file it replaces (Owl Council 3, T5)", async () => {
    const c = await consignment();
    const pod = await truckingDocumentService.upload(user, c.id, { kind: "POD", fileName: "blurry.jpg", fileBase64: PDF });
    store.consignments.find((x) => x.id === c.id)!.podReceivedAt = new Date("2026-10-15T09:00:00Z");
    await truckingDocumentService.replacePod(manager, pod.id, { fileName: "pod.pdf", fileBase64: SCAN, reason: "first photo unreadable" });
    const sent = outboxOf("pod").map((r) => r.payload);
    expect(sent).toEqual([expect.objectContaining({ fileName: "pod.pdf", stampedAt: "2026-10-15T09:00:00.000Z", replacesSha256: store.documents.find((d) => d.id === pod.id)!.sha256 })]);
  });

  it("a checked POD replaced by another file is checked again: the check is taken back and the job leaves ready to bill (S6-04)", async () => {
    const c = await consignment();
    const pod = await truckingDocumentService.upload(user, c.id, { kind: "POD", fileName: "first.jpg", fileBase64: PDF });
    const row = store.consignments.find((x) => x.id === c.id)!;
    Object.assign(row, {
      pickedUpAt: new Date("2026-10-14T06:00:00Z"),
      deliveredAt: new Date("2026-10-14T14:00:00Z"),
      podReceivedAt: new Date("2026-10-15T09:00:00Z"),
      podCheckedAt: new Date("2026-10-15T09:05:00Z"),
      podCheckedBy: "Jana Nováková",
      podCondition: "CLEAN",
      readyToBillAt: new Date("2026-10-15T09:05:00Z"),
      status: "READY_TO_BILL",
    });
    await truckingDocumentService.replacePod(manager, pod.id, { fileName: "right-cmr.pdf", fileBase64: SCAN, reason: "the haulier sent the right CMR, 1 pallet damaged" });
    expect(row).toMatchObject({ podCheckedAt: null, podCheckedBy: null, podCondition: null, readyToBillAt: null, status: "POD_RECEIVED" });
    expect(row.podReceivedAt).not.toBeNull();
    expect(eventsOf("document_replaced").map((e) => (e.payload as { summary: string }).summary)).toEqual([
      "POD replaced by a manager: first.jpg → right-cmr.pdf",
      "POD check taken back: it was made on the replaced file (first.jpg → right-cmr.pdf) — check the new POD",
    ]);
  });

  it("a POD replaced before its stamp waits for the stamp: nothing goes to the job yet", async () => {
    const c = await consignment();
    const pod = await truckingDocumentService.upload(user, c.id, { kind: "POD", fileName: "blurry.jpg", fileBase64: PDF });
    await truckingDocumentService.replacePod(manager, pod.id, { fileName: "pod.pdf", fileBase64: SCAN, reason: "first photo unreadable" });
    expect(outboxOf("pod")).toEqual([]);
  });

  it("removes the stored file when the save fails", async () => {
    const c = await consignment();
    const pod = await truckingDocumentService.upload(user, c.id, { kind: "POD", fileName: "pod.pdf", fileBase64: PDF });
    // Someone else replaced it meanwhile: the retire finds no live row.
    const { truckingDocumentRepository } = await import("../repositories/truckingDocument.repository");
    vi.mocked(truckingDocumentRepository.retire).mockResolvedValueOnce(null);
    vi.mocked(truckingDocumentBucket.upload).mockClear();
    await expect(truckingDocumentService.replacePod(manager, pod.id, { fileName: "new.pdf", fileBase64: SCAN, reason: "better copy" })).rejects.toMatchObject({ code: "aborted" });
    const key = vi.mocked(truckingDocumentBucket.upload).mock.calls[0]![0];
    expect(truckingDocumentBucket.remove).toHaveBeenCalledWith(key);
  });
});

// Test Council S9-11: odd replacements left the job with no live POD (the job holds each file once, by its
// fingerprint, and the old one is renamed "REPLACED –").
describe("a POD is never replaced by itself (Test Council S9-11)", () => {
  it("refuses the file already on file, and one that was replaced before (A → B → A), before anything is stored", async () => {
    const c = await consignment();
    const pod = await truckingDocumentService.upload(user, c.id, { kind: "POD", fileName: "a.pdf", fileBase64: PDF });
    vi.mocked(truckingDocumentBucket.upload).mockClear();
    await expect(truckingDocumentService.replacePod(manager, pod.id, { fileName: "same.pdf", fileBase64: PDF, reason: "better copy" })).rejects.toMatchObject({
      code: "failed_precondition",
      message: "This file is the POD already on file, or one that was replaced before: choose the corrected file",
    });
    expect(truckingDocumentBucket.upload).not.toHaveBeenCalled();
    const b = await truckingDocumentService.replacePod(manager, pod.id, { fileName: "b.pdf", fileBase64: SCAN, reason: "better copy" });
    await expect(truckingDocumentService.replacePod(manager, b.id, { fileName: "a-again.pdf", fileBase64: PDF, reason: "back to the first" })).rejects.toMatchObject({ code: "failed_precondition" });
    // A third file is fine; the list holds exactly one live POD throughout.
    await truckingDocumentService.replacePod(manager, b.id, { fileName: "c.pdf", fileBase64: THIRD, reason: "the signed one" });
    expect((await truckingDocumentService.list(user, c.id)).map((d) => d.fileName)).toEqual(["c.pdf"]);
  });

  it("decides whether the POD went to the job from the consignment as the lock left it: a stamp set a moment ago is seen", async () => {
    const c = await consignment();
    const pod = await truckingDocumentService.upload(user, c.id, { kind: "POD", fileName: "a.pdf", fileBase64: PDF });
    // Read before the transaction: not stamped. The stamp lands before the replace takes the job's lock.
    const stale = structuredClone(store.consignments.find((x) => x.id === c.id)!);
    Object.assign(store.consignments.find((x) => x.id === c.id)!, { podReceivedAt: new Date("2026-10-15T09:00:00Z"), status: "POD_RECEIVED" });
    vi.mocked(consignmentRepository.find).mockResolvedValueOnce(stale);
    await truckingDocumentService.replacePod(manager, pod.id, { fileName: "b.pdf", fileBase64: SCAN, reason: "better copy" });
    expect(outboxOf("pod").map((r) => r.payload)).toEqual([expect.objectContaining({ fileName: "b.pdf", stampedAt: "2026-10-15T09:00:00.000Z" })]);
    // The POD's own lock, then the job's consignments, then the document rows (services/lockOrder.ts).
    const { truckingDocumentRepository } = await import("../repositories/truckingDocument.repository");
    const order = (fn: unknown) => vi.mocked(fn as (...a: never[]) => unknown).mock.invocationCallOrder.at(-1)!;
    expect(order(truckingDocumentRepository.lockPod)).toBeLessThan(order(consignmentRepository.forShipmentLocked));
    expect(order(consignmentRepository.forShipmentLocked)).toBeLessThan(order(truckingDocumentRepository.retire));
  });
});

// Test Council S9-Q6: a POD checked "clean" on a blurry photo, then replaced by a scan that shows damage remarks,
// kept its clean check: Billing and the haulier's payment went ahead.
describe("a replaced POD is checked again (Test Council S9-Q6)", () => {
  const checkedReady = async () => {
    const c = await consignment();
    const pod = await truckingDocumentService.upload(user, c.id, { kind: "POD", fileName: "blurry.jpg", fileBase64: PDF });
    Object.assign(store.consignments.find((x) => x.id === c.id)!, {
      pickedUpAt: new Date("2026-10-14T08:00:00Z"),
      deliveredAt: new Date("2026-10-15T08:00:00Z"),
      podReceivedAt: new Date("2026-10-15T09:00:00Z"),
      podCheckedAt: new Date("2026-10-15T09:05:00Z"),
      podCheckedBy: "Jana Nováková",
      podCondition: "CLEAN",
      readyToBillAt: new Date("2026-10-15T09:05:00Z"),
      status: "READY_TO_BILL",
    });
    return { c, pod };
  };
  const rowOf = (id: string) => store.consignments.find((x) => x.id === id)!;

  it("without a check of the new file the old check is cleared: the POD is to check again and the consignment leaves Ready to bill", async () => {
    const { c, pod } = await checkedReady();
    await truckingDocumentService.replacePod(manager, pod.id, { fileName: "scan.pdf", fileBase64: SCAN, reason: "first photo unreadable" });
    expect(rowOf(c.id)).toMatchObject({ podCheckedAt: null, podCheckedBy: null, podCondition: null, readyToBillAt: null, status: "POD_RECEIVED" });
    // The stamps stay: the POD is in, it is its check that is asked again.
    expect(rowOf(c.id).podReceivedAt).not.toBeNull();
    expect((eventsOf("document_replaced").at(-1)!.payload as { summary: string }).summary).toContain("POD check taken back: it was made on the replaced file");
    expect(outboxOf("billing")).toEqual([]);
  });

  // Review 4, M1: the clerk who typed the haulier's invoice uploads any photo, and the "stamped without a POD file" hold was gone.
  it("a POD file a user uploads after the POD was stamped and checked without one takes the check back (Review 4 M1)", async () => {
    const c = await consignment();
    Object.assign(rowOf(c.id), {
      pickedUpAt: new Date("2026-10-14T08:00:00Z"),
      deliveredAt: new Date("2026-10-15T08:00:00Z"),
      podReceivedAt: new Date("2026-10-15T09:00:00Z"),
      podCheckedAt: new Date("2026-10-15T09:00:00Z"),
      podCheckedBy: "Jana Nováková",
      podCondition: "CLEAN",
      readyToBillAt: new Date("2026-10-15T09:00:00Z"),
      status: "READY_TO_BILL",
    });
    await truckingDocumentService.upload(user, c.id, { kind: "POD", fileName: "photo.jpg", fileBase64: PDF });
    expect(rowOf(c.id)).toMatchObject({ podCheckedAt: null, podCondition: null, readyToBillAt: null, status: "POD_RECEIVED" });
    expect(rowOf(c.id).podReceivedAt).not.toBeNull();
    expect((eventsOf("document_replaced").at(-1)!.payload as { summary: string }).summary).toContain("it was made without a POD file, and a file is in now (photo.jpg)");
    expect(outboxOf("pod").map((r) => (r.payload as { fileName: string }).fileName)).toEqual(["photo.jpg"]);
  });

  it("a POD file uploaded before the POD is stamped changes nothing: the stamp that follows carries the check", async () => {
    const c = await consignment();
    await truckingDocumentService.upload(user, c.id, { kind: "POD", fileName: "photo.jpg", fileBase64: PDF });
    expect(eventsOf("document_replaced")).toEqual([]);
    expect(outboxOf("pod")).toEqual([]);
  });

  // Review 4, minor 2: the check sent with a replacement passes what a check of its own passes.
  it("asks why when a manager replaces a haulier's POD that says with remarks and checks the new file Clean", async () => {
    const { c, pod } = await checkedReady();
    Object.assign(store.documents.find((d) => d.id === pod.id)!, { source: "HAULIER", haulierCondition: "REMARKS", haulierRemarks: "1 pallet wet" });
    const replace = (podCheck: Record<string, unknown>) => truckingDocumentService.replacePod(manager, pod.id, { fileName: "scan.pdf", fileBase64: SCAN, reason: "first photo unreadable", podCheck });
    await expect(replace({ condition: "CLEAN" })).rejects.toMatchObject({ code: "invalid_argument", message: expect.stringContaining("The haulier says this POD has remarks") });
    expect(store.documents.find((d) => d.id === pod.id)!.deletedAt).toBeNull();
    await replace({ condition: "CLEAN", reason: "The right CMR has no note" });
    expect(rowOf(c.id).podCondition).toBe("CLEAN");
    expect((eventsOf("pod_checked").at(-1)!.payload as { summary: string }).summary).toContain('although the haulier says "with remarks" (1 pallet wet): The right CMR has no note');
  });

  it("with the manager's check of the new file - with remarks - the check is the new one and its exception holds Billing", async () => {
    const { c, pod } = await checkedReady();
    await truckingDocumentService.replacePod(manager, pod.id, {
      fileName: "scan.pdf",
      fileBase64: SCAN,
      reason: "first photo unreadable",
      podCheck: { condition: "REMARKS", remarkKind: "DAMAGE", remarks: "2 cartons crushed, noted by the receiver" },
    });
    expect(rowOf(c.id)).toMatchObject({ podCondition: "REMARKS", podRemarks: "2 cartons crushed, noted by the receiver", readyToBillAt: null, status: "POD_RECEIVED" });
    expect(rowOf(c.id).podCheckedAt).not.toBeNull();
    expect(store.exceptions).toEqual([expect.objectContaining({ consignmentId: c.id, kind: "DAMAGE" })]);
  });

  it("with a clean check of the new file it is ready to bill again at once", async () => {
    const { c, pod } = await checkedReady();
    await truckingDocumentService.replacePod(manager, pod.id, { fileName: "scan.pdf", fileBase64: SCAN, reason: "first photo unreadable", podCheck: { condition: "CLEAN" } });
    expect(rowOf(c.id)).toMatchObject({ podCondition: "CLEAN", status: "READY_TO_BILL" });
    expect(rowOf(c.id).readyToBillAt).not.toBeNull();
  });

  it("a POD replaced before it was checked stays to check, as before", async () => {
    const c = await consignment();
    const pod = await truckingDocumentService.upload(user, c.id, { kind: "POD", fileName: "blurry.jpg", fileBase64: PDF });
    Object.assign(rowOf(c.id), { podReceivedAt: new Date("2026-10-15T09:00:00Z"), status: "POD_RECEIVED" });
    await truckingDocumentService.replacePod(manager, pod.id, { fileName: "scan.pdf", fileBase64: SCAN, reason: "first photo unreadable" });
    expect(rowOf(c.id)).toMatchObject({ podCheckedAt: null, status: "POD_RECEIVED" });
    expect(store.exceptions).toEqual([]);
  });
});
