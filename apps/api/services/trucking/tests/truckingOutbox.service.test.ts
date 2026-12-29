import { beforeEach, describe, expect, it, vi } from "vitest";

// Where each kind of outbox row goes, and as whom.
const bucket = vi.hoisted(() => ({ download: vi.fn(async () => Buffer.from("pdf bytes")) }));
vi.mock("../storage/documentBucket", () => ({ truckingDocumentBucket: bucket }));
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/clients", () => ({
  shipments: {
    _internalShipmentMarkBilling: vi.fn(),
    _internalShipmentRoadHandledBy: vi.fn(),
    shipmentUpdate: vi.fn(),
    _internalModuleDocument: vi.fn(),
    _internalModuleDocumentReplaced: vi.fn(),
    _internalTrackingFact: vi.fn(),
    _internalTrackingFactVoid: vi.fn(),
    _internalTruckingClaimFile: vi.fn(),
    _internalTruckingExceptionNotice: vi.fn(),
    _internalTruckingQuoteLinesReplaced: vi.fn(async () => ({ written: 1 })),
  },
  invoicing: { _internalInvoicingTruckingLines: vi.fn() },
  auth: { userLookup: vi.fn(), _internalServiceUser: vi.fn() },
}));
vi.mock("../db/db", () => ({ db: {} }));
vi.mock("../repositories/truckingOutbox.repository", () => ({ truckingOutboxRepository: {} }));
vi.mock("../repositories/event.repository", () => ({ appendEvent: vi.fn() }));
const exceptions = vi.hoisted(() => ({ setJobClaim: vi.fn() }));
const consignments = vi.hoisted(() => ({ find: vi.fn(async (): Promise<unknown> => ({ id: "c1", ref: "TCZ2026000012", notices: [] })) }));
vi.mock("../repositories/consignment.repository", () => ({ consignmentRepository: consignments }));
vi.mock("../repositories/exception.repository", () => ({ exceptionRepository: exceptions }));

import { auth, invoicing, shipments } from "~encore/clients";
import { outboxErrorText, sendRow } from "../services/truckingOutbox.service";
import type { TruckingOutboxRecord } from "../schemas/truckingOutbox.schema";

const C = "00000000-0000-0000-0000-000000000001";
const U = "00000000-0000-0000-0000-000000000002";
const S = "00000000-0000-0000-0000-0000000000d1";
const row = (kind: TruckingOutboxRecord["kind"], payload: Record<string, unknown>) =>
  ({ id: "o1", companyId: C, consignmentId: "c1", shipmentId: S, kind, payload, actingUserId: U, actingRole: "user", attempts: 1 }) as TruckingOutboxRecord;
const authData = { userID: U, companyID: C, role: "manager" };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth.userLookup).mockResolvedValue({ users: [{ id: U, name: "Jana", role: "manager" }] } as never);
});

describe("outbox delivery", () => {
  it("writes dates and plate through ShipmentUpdate as the acting user (with the role they have now)", async () => {
    await sendRow(row("planned", { pickupDate: "2026-10-16", plannedDeliveryDate: "2026-10-19" }));
    expect(shipments.shipmentUpdate).toHaveBeenCalledWith({ shipmentId: S, pickupDate: "2026-10-16", plannedDeliveryDate: "2026-10-19" }, { authData: { ...authData, appWrite: true } });
    await sendRow(row("delivered", { actualDeliveryDate: "2026-10-16" }));
    expect(shipments.shipmentUpdate).toHaveBeenLastCalledWith({ shipmentId: S, actualDeliveryDate: "2026-10-16" }, { authData: { ...authData, appWrite: true } });
  });

  it("files a claim against the haulier in the job's claims file, as the manager who decided it (Owl Council 3, D15)", async () => {
    const claim = { truckingExceptionId: "e1", haulierCustomerId: "h1", supplier: "Bravo Trans", reason: "Damage", amount: 1200, currency: "CZK" };
    await sendRow(row("claim", claim));
    expect(shipments._internalTruckingClaimFile).toHaveBeenCalledWith({ shipmentId: S, ...claim }, { authData });
  });

  it("tells the job of an exception, and keeps the job's cargo claim it is on (Owl Council 3, S5)", async () => {
    const notice = { exceptionId: "e1", kind: "DAMAGE", failedReason: null, label: "Damage", consignmentRef: "TCZ2026000017", pieces: 2, note: "crushed" };
    vi.mocked(shipments._internalTruckingExceptionNotice).mockResolvedValueOnce({ posted: true, claimId: "k1", claimOpened: true });
    await sendRow(row("exception_notice", notice));
    expect(shipments._internalTruckingExceptionNotice).toHaveBeenCalledWith({ shipmentId: S, ...notice }, { authData });
    expect(exceptions.setJobClaim).toHaveBeenCalledWith(C, "e1", "k1", true);
    // A waiting time opens no claim: nothing is kept.
    vi.mocked(shipments._internalTruckingExceptionNotice).mockResolvedValueOnce({ posted: true, claimId: null, claimOpened: false });
    await sendRow(row("exception_notice", { ...notice, kind: "WAITING_TIME", label: "Waiting time 45 min" }));
    expect(exceptions.setJobClaim).toHaveBeenCalledTimes(1);
  });

  it("asks Shipments for the Billing step, and pushes the cost lines to invoicing", async () => {
    await sendRow(row("billing", {}));
    expect(shipments._internalShipmentMarkBilling).toHaveBeenCalledWith({ shipmentId: S }, { authData });
  });

  it("names the booker as the job's Handled By, as the user who booked (Council Outlay 16, D18)", async () => {
    await sendRow(row("handled_by", {}));
    expect(shipments._internalShipmentRoadHandledBy).toHaveBeenCalledExactlyOnceWith({ shipmentId: S }, { authData });
  });

  it("hands the POD to the job's Documents once per file, and to its timeline once per stamp", async () => {
    await sendRow(row("pod", { fileName: "pod.pdf", contentType: "application/pdf", sha256: "abc", storageKey: "c/1/x", stampedAt: "2026-11-05T09:00:00.000Z" }));
    expect(bucket.download).toHaveBeenCalledWith("c/1/x");
    expect(shipments._internalModuleDocument).toHaveBeenCalledWith(
      { shipmentId: S, fileName: "pod.pdf", fileType: "application/pdf", contentBase64: Buffer.from("pdf bytes").toString("base64"), documentType: "CMR / POD", sourceRef: "trucking:abc" },
      { authData },
    );
    expect(shipments._internalTrackingFact).toHaveBeenCalledWith(
      { shipmentId: S, kind: "pod_received", occurredAt: "2026-11-05T09:00:00.000Z", note: "pod.pdf", externalId: "pod:c1:2026-11-05T09:00:00.000Z" },
      { authData },
    );
  });

  it("hands a replaced POD to the job and marks the old file there replaced; the stamp's fact stays (Owl Council 3, T5)", async () => {
    await sendRow(row("pod", { fileName: "pod2.pdf", contentType: "application/pdf", sha256: "new", storageKey: "c/1/y", stampedAt: "2026-11-05T09:00:00.000Z", replacesSha256: "abc" }));
    expect(shipments._internalModuleDocument).toHaveBeenCalledWith(expect.objectContaining({ fileName: "pod2.pdf", sourceRef: "trucking:new" }), { authData });
    expect(shipments._internalModuleDocumentReplaced).toHaveBeenCalledWith({ shipmentId: S, sourceRef: "trucking:abc" }, { authData });
    expect(shipments._internalTrackingFact).not.toHaveBeenCalled();
  });

  it("takes a voided POD's fact off the job's timeline and leaves its file in the Documents", async () => {
    await sendRow(row("pod", { stampedAt: "2026-11-05T09:00:00.000Z", voided: true }));
    expect(shipments._internalTrackingFactVoid).toHaveBeenCalledWith({ shipmentId: S, externalId: "pod:c1:2026-11-05T09:00:00.000Z" }, { authData });
    expect(bucket.download).not.toHaveBeenCalled();
    expect(shipments._internalModuleDocument).not.toHaveBeenCalled();
    expect(shipments._internalTrackingFact).not.toHaveBeenCalled();
  });

  it("puts a stamp on the job's timeline, and its void takes back that stamp's fact only", async () => {
    const T1 = "2026-11-05T09:00:00.000Z";
    const T2 = "2026-11-05T11:30:00.000Z";
    await sendRow(row("stamp", { stamp: "confirmed", at: T1 }));
    expect(shipments._internalTrackingFact).toHaveBeenLastCalledWith(
      { shipmentId: S, kind: "haulier_confirmed", occurredAt: T1, note: "", externalId: `stamp:c1:confirmed:${T1}` },
      { authData },
    );
    // Stamped again after a void that failed for good: a fact of its own, not deduplicated
    // against the first one still on the timeline ...
    await sendRow(row("stamp", { stamp: "confirmed", at: T2 }));
    expect(shipments._internalTrackingFact).toHaveBeenLastCalledWith(expect.objectContaining({ externalId: `stamp:c1:confirmed:${T2}` }), { authData });
    // ... and the failed void, sent again by a manager, takes back only the first.
    await sendRow(row("stamp", { stamp: "confirmed", at: T1, voided: true }));
    expect(shipments._internalTrackingFactVoid).toHaveBeenCalledWith({ shipmentId: S, externalId: `stamp:c1:confirmed:${T1}` }, { authData });
    await sendRow(row("stamp", { stamp: "pickedUp", at: T2 }));
    expect(shipments._internalTrackingFact).toHaveBeenLastCalledWith(
      { shipmentId: S, kind: "picked_up", occurredAt: T2, note: "", externalId: `stamp:c1:pickedUp:${T2}` },
      { authData },
    );
  });

  it("hands the delivery advice to the job's timeline", async () => {
    await sendRow(row("delivery_advice", { at: "2026-11-05T09:00:00.000Z", text: "By phone to Jan" }));
    expect(shipments._internalTrackingFact).toHaveBeenCalledWith(
      { shipmentId: S, kind: "delivery_advised", occurredAt: "2026-11-05T09:00:00.000Z", note: "By phone to Jan", externalId: "avizace:c1:2026-11-05T09:00:00.000Z" },
      { authData },
    );
    const costs = { sourceRef: "trucking:trip:t1", buying: [{ description: "x" }], selling: [] };
    await sendRow(row("costs", costs));
    expect(invoicing._internalInvoicingTruckingLines).toHaveBeenCalledWith({ shipmentId: S, ...costs }, { authData });
  });

  it("tells the job's history of every quote line its costs push replaced, as the acting user; nothing replaced, nothing told (Review 3, M1)", async () => {
    const costs = { sourceRef: "trucking:consignment:k1", buying: [], selling: [{ description: "x" }] };
    const replaced = [{ id: "00000000-0000-0000-0000-0000000000e1", side: "selling" as const, quoteNumber: "QCZ1", description: "Fuel surcharge 10 %", amount: 1000, currency: "CZK" }];
    vi.mocked(invoicing._internalInvoicingTruckingLines).mockResolvedValueOnce({ buying: 0, selling: 1, sellingKept: 0, differences: [], replacedQuoteLines: replaced });
    await sendRow(row("costs", costs));
    expect(shipments._internalTruckingQuoteLinesReplaced).toHaveBeenCalledWith({ shipmentId: S, by: "TCZ2026000012", lines: replaced }, { authData });
    vi.mocked(shipments._internalTruckingQuoteLinesReplaced).mockClear();
    vi.mocked(invoicing._internalInvoicingTruckingLines).mockResolvedValueOnce({ buying: 0, selling: 1, sellingKept: 0, differences: [] });
    await sendRow(row("costs", costs));
    expect(shipments._internalTruckingQuoteLinesReplaced).not.toHaveBeenCalled();
    // The history not taken: the row fails and is sent again (Invoicing names the lines again, Shipments keeps each once).
    vi.mocked(invoicing._internalInvoicingTruckingLines).mockResolvedValueOnce({ buying: 0, selling: 1, sellingKept: 0, differences: [], replacedQuoteLines: replaced });
    vi.mocked(shipments._internalTruckingQuoteLinesReplaced).mockRejectedValueOnce(new Error("shipments down"));
    await expect(sendRow(row("costs", costs))).rejects.toThrow("shipments down");
  });

  it("sends a row a superadmin caused while working as the company as them, with their own company", async () => {
    const ROOT = "00000000-0000-0000-0000-0000000000aa";
    const PLATFORM = "00000000-0000-0000-0000-0000000000bb";
    vi.mocked(auth.userLookup).mockResolvedValue({ users: [{ id: ROOT, name: "Root", role: "superadmin", homeCompanyId: PLATFORM }] } as never);
    await sendRow({ ...row("plate", { plateNumber: "1AB 2345" }), actingUserId: ROOT, actingRole: "superadmin" });
    expect(auth.userLookup).toHaveBeenCalledWith({ ids: [ROOT], orSuperadmin: true }, { authData: { userID: ROOT, companyID: C, role: "superadmin" } });
    expect(shipments.shipmentUpdate).toHaveBeenCalledWith(
      { shipmentId: S, plateNumber: "1AB 2345" },
      { authData: { userID: ROOT, companyID: C, role: "superadmin", homeCompanyID: PLATFORM, appWrite: true } },
    );
  });

  it("goes as the company's service identity when the acting user is gone", async () => {
    vi.mocked(auth._internalServiceUser).mockResolvedValue({ userId: "sys" });
    vi.mocked(auth.userLookup).mockImplementation((async ({ ids }: { ids: string[] }) => ({ users: ids.includes("sys") ? [{ id: "sys", name: "Trucking (system)", role: "user" }] : [] })) as never);
    await sendRow(row("delivered", { actualDeliveryDate: "2026-10-16" }));
    expect(shipments.shipmentUpdate).toHaveBeenCalledWith(expect.objectContaining({ shipmentId: S, actualDeliveryDate: "2026-10-16" }), { authData: { userID: "sys", companyID: C, role: "user", appWrite: true } });
  });

  it("says why a refused update was not sent", () => {
    expect(outboxErrorText({ code: "permission_denied" })).toBe("The user who made the change may no longer change this job");
  });
});
