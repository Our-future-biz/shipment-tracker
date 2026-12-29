import { beforeEach, describe, expect, it, vi } from "vitest";

// A document customs has approved stays as it is for a regular user: no re-typing it and no
// undoing or re-stamping its approval. A manager may. Run against a stand-in repository.
const repo = vi.hoisted(() => ({ getForShipment: vi.fn(), updateReview: vi.fn(), documentTypesByShipmentIds: vi.fn(), softDeleteForCompany: vi.fn() }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), error: vi.fn() } }));
vi.mock("../../repositories/shipmentAttachment.repository", () => ({ shipmentAttachmentRepository: repo }));
// The write turn: its work runs at once, handed this stand-in for the transaction.
const TX = vi.hoisted(() => ({ fake: "tx" }));
const turn = vi.hoisted(() => ({ writeTurn: vi.fn(), getInTurn: vi.fn() }));
const audit = vi.hoisted(() => ({ create: vi.fn() }));
const changeRequests = vi.hoisted(() => ({ closeOfDeleted: vi.fn() }));
vi.mock("../../repositories/shipment.repository", () => ({ shipmentRepository: turn }));
vi.mock("../../repositories/shipmentAudit.repository", () => ({ shipmentAuditRepository: audit }));
vi.mock("../../repositories/documentChangeRequest.repository", () => ({ documentChangeRequestRepository: changeRequests }));
vi.mock("~encore/clients", () => ({ invoicing: { _internalSupplierInvoiceOfDocument: async () => ({ invoice: null }) } }));
vi.mock("../../storage/attachmentBucket", () => ({ attachmentBucket: { remove: vi.fn(async () => undefined) } }));
vi.mock("../../../../lib/superadminNames", () => ({ withSuperadminNames: async (names: Map<string, string>) => names }));
vi.mock("../../../../lib/userNames", () => ({ userNames: async () => new Map([["customs", "Petr Celník"], ["m", "Marie Malá"]]) }));
vi.mock("../../lib/contentToken", () => ({ attachmentContentUrl: () => "/file", companyOfContentToken: () => null }));
// The shipment is live (a deleted one's documents: attachment.service.test).
vi.mock("../../services/shipment.service", () => ({ shipmentService: { requireLive: vi.fn() } }));

import { selfClosedComment } from "../../lib/selfClosed";
import { attachmentService } from "../../services/attachment.service";

const SHIPMENT = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c01";
const DOC = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c02";
const row = (over: Record<string, unknown> = {}) => ({
  id: DOC,
  shipmentId: SHIPMENT,
  companyId: "c1",
  fileName: "invoice.pdf",
  fileSize: 1,
  fileType: "application/pdf",
  storageKey: "k",
  uploadedById: null,
  commentId: null,
  documentType: "Invoice",
  customsStatus: "approved",
  customsNote: "",
  customsReviewedAt: new Date("2026-11-06T10:00:00Z"),
  customsReviewedById: "customs",
  sourceRef: "",
  createdAt: new Date("2026-11-06T09:00:00Z"),
  updatedAt: new Date("2026-11-06T10:00:00Z"),
  deletedAt: null,
  ...over,
});

beforeEach(() => {
  vi.resetAllMocks();
  repo.getForShipment.mockResolvedValue(row());
  repo.documentTypesByShipmentIds.mockResolvedValue([]);
  repo.softDeleteForCompany.mockImplementation(async () => row());
  changeRequests.closeOfDeleted.mockResolvedValue([]);
  turn.writeTurn.mockImplementation(async (_id: string, _company: string, work: (tx: unknown) => Promise<unknown>) => work(TX));
  turn.getInTurn.mockResolvedValue({ customsStatus: "Customs Cleared/Released" });
  repo.updateReview.mockImplementation(async (_id, _s, _c, data) => row(data));
});

describe("re-typing a document", () => {
  it("is refused to a regular user once it is approved, in the same write", async () => {
    repo.updateReview.mockResolvedValueOnce(null);
    await expect(attachmentService.classify(SHIPMENT, DOC, "c1", "Packing list", "m", "user")).rejects.toMatchObject({ code: "permission_denied" });
    expect(repo.updateReview).toHaveBeenCalledWith(DOC, SHIPMENT, "c1", expect.objectContaining({ documentType: "Packing list" }), { unlessApproved: true }, TX);
  });

  it("is a manager's to do, and a missing document is not found", async () => {
    await expect(attachmentService.classify(SHIPMENT, DOC, "c1", "Packing list", "m", "manager")).resolves.toMatchObject({ documentType: "Packing list" });
    expect(repo.updateReview).toHaveBeenCalledWith(DOC, SHIPMENT, "c1", { documentType: "Packing list", customsStatus: "", customsNote: "", customsReviewedAt: null, customsReviewedById: null }, { unlessApproved: false }, TX);
    repo.updateReview.mockResolvedValueOnce(null);
    repo.getForShipment.mockResolvedValueOnce(null);
    await expect(attachmentService.classify(SHIPMENT, DOC, "c1", "Other", "m", "user")).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("re-typing a document judged since the page was read", () => {
  const declined = () => row({ customsStatus: "declined", customsNote: "Blurred" });
  const retype = (expected?: "" | "approved" | "declined", type = "Packing list") => attachmentService.classify(SHIPMENT, DOC, "c1", type, "m", "user", expected);
  beforeEach(() => repo.getForShipment.mockImplementation(async () => declined()));

  it("is refused with the verdict and its reason, and nothing is written", async () => {
    await expect(retype("")).rejects.toMatchObject({
      code: "aborted",
      message: "This document was judged meanwhile: Petr Celník has declined it (Blurred). Your change of its type was not saved - look at the document again",
    });
    expect(repo.updateReview).not.toHaveBeenCalled();
    expect(audit.create).not.toHaveBeenCalled();
  });

  it("goes through when the decline was seen, or the page does not say what it showed", async () => {
    for (const expected of ["declined", undefined] as const) {
      await expect(retype(expected)).resolves.toMatchObject({ documentType: "Packing list", customsStatus: "" });
    }
  });

  it("is no matter when the document has that type already: its verdict stays", async () => {
    await retype("", "Invoice");
    expect(repo.updateReview).toHaveBeenCalledWith(DOC, SHIPMENT, "c1", { documentType: "Invoice" }, { unlessApproved: true }, TX);
  });
});

describe("customs' review of an approved document", () => {
  it("can't be taken back by a regular user", async () => {
    await expect(attachmentService.review(SHIPMENT, DOC, "c1", "", "", "u", "user")).rejects.toMatchObject({ code: "permission_denied" });
    await expect(attachmentService.review(SHIPMENT, DOC, "c1", "declined", "No", "u", "user")).rejects.toMatchObject({ code: "permission_denied" });
    expect(repo.updateReview).not.toHaveBeenCalled();
  });

  it("isn't stamped again by a regular user's second approval", async () => {
    const item = await attachmentService.review(SHIPMENT, DOC, "c1", "approved", "", "u", "user");
    expect(item.customsStatus).toBe("approved");
    expect(repo.updateReview).not.toHaveBeenCalled();
  });

  it("is refused when it was approved between the read and the write", async () => {
    repo.getForShipment.mockResolvedValue(row({ customsStatus: "" }));
    repo.updateReview.mockResolvedValueOnce(null);
    await expect(attachmentService.review(SHIPMENT, DOC, "c1", "declined", "Blurred", "u", "user")).rejects.toMatchObject({ code: "permission_denied" });
  });

  it("is a manager's to change", async () => {
    await expect(attachmentService.review(SHIPMENT, DOC, "c1", "", "", "m", "manager")).resolves.toMatchObject({ customsStatus: "" });
    expect(repo.updateReview).toHaveBeenCalledWith(DOC, SHIPMENT, "c1", expect.objectContaining({ customsStatus: "" }), { unlessApproved: false }, TX);
  });
});

describe("approving a document one uploaded oneself (four eyes, D19)", () => {
  const mine = () => row({ customsStatus: "", uploadedById: "u" });

  it("is refused to a regular user, and nothing is written", async () => {
    repo.getForShipment.mockResolvedValue(mine());
    await expect(attachmentService.review(SHIPMENT, DOC, "c1", "approved", "", "u", "user")).rejects.toMatchObject({
      code: "permission_denied",
      message: "You uploaded this document: a colleague or a manager approves it",
    });
    expect(repo.updateReview).not.toHaveBeenCalled();
  });

  it("leaves declining it, and putting it back to pending, to them", async () => {
    repo.getForShipment.mockResolvedValue(mine());
    await expect(attachmentService.review(SHIPMENT, DOC, "c1", "declined", "Wrong file", "u", "user")).resolves.toMatchObject({ customsStatus: "declined" });
    repo.getForShipment.mockResolvedValue(row({ customsStatus: "declined", uploadedById: "u" }));
    await expect(attachmentService.review(SHIPMENT, DOC, "c1", "", "", "u", "user")).resolves.toMatchObject({ customsStatus: "" });
  });

  it("is a colleague's to do, and a manager's even on their own upload", async () => {
    repo.getForShipment.mockResolvedValue(mine());
    await expect(attachmentService.review(SHIPMENT, DOC, "c1", "approved", "", "colleague", "user")).resolves.toMatchObject({ customsStatus: "approved" });
    await expect(attachmentService.review(SHIPMENT, DOC, "c1", "approved", "", "u", "manager")).resolves.toMatchObject({ customsStatus: "approved" });
  });

  it("does not hold the app's own review to it (no role), nor a document with no uploader on record", async () => {
    repo.getForShipment.mockResolvedValue(mine());
    await expect(attachmentService.review(SHIPMENT, DOC, "c1", "approved", "", "u")).resolves.toMatchObject({ customsStatus: "approved" });
    repo.getForShipment.mockResolvedValue(row({ customsStatus: "", uploadedById: null }));
    await expect(attachmentService.review(SHIPMENT, DOC, "c1", "approved", "", "u", "user")).resolves.toMatchObject({ customsStatus: "approved" });
  });
});

/** The history's lines, as they are written (field, before, after). */
const lines = () => audit.create.mock.calls.map(([entry]) => [entry.field, entry.oldValue, entry.newValue]);

describe("what the shipment's History keeps of customs' review", () => {
  const pending = { customsStatus: "", customsReviewedAt: null, customsReviewedById: null };

  it("says a document was approved, or declined with its reason, in the write of the verdict", async () => {
    repo.getForShipment.mockResolvedValue(row(pending));
    await attachmentService.review(SHIPMENT, DOC, "c1", "approved", "", "m", "manager");
    await attachmentService.review(SHIPMENT, DOC, "c1", "declined", " Blurred ", "m", "manager");
    expect(lines()).toEqual([
      ["documentReview", "invoice.pdf (Commercial Invoice): waiting for review", "invoice.pdf (Commercial Invoice): approved"],
      ["documentReview", "invoice.pdf (Commercial Invoice): waiting for review", "invoice.pdf (Commercial Invoice): declined — Blurred"],
    ]);
    expect(audit.create).toHaveBeenCalledWith(expect.objectContaining({ companyId: "c1", shipmentId: SHIPMENT, userId: "m" }), TX);
  });

  it("keeps who had given the verdict, when and why, when it is taken back", async () => {
    await attachmentService.review(SHIPMENT, DOC, "c1", "", "", "m", "manager");
    repo.getForShipment.mockResolvedValue(row({ customsStatus: "declined", customsNote: "No stamp" }));
    await attachmentService.review(SHIPMENT, DOC, "c1", "", "", "m", "manager");
    expect(lines().map((l) => l[1])).toEqual([
      expect.stringMatching(/: approved by Petr Celník on 06\.11\.2026 11:00$/),
      expect.stringMatching(/: declined by Petr Celník on .* — No stamp$/),
    ]);
    expect(lines().every((l) => l[2] === "invoice.pdf (Commercial Invoice): waiting for review")).toBe(true);
  });

  it("says the customs status the documents moved, and nothing when they did not", async () => {
    const both = (invoice: string) => [
      { documentType: "Invoice", customsStatus: invoice },
      { documentType: "Packing list", customsStatus: "approved" },
    ];
    repo.documentTypesByShipmentIds.mockResolvedValueOnce(both("approved")).mockResolvedValueOnce(both(""));
    await attachmentService.review(SHIPMENT, DOC, "c1", "", "", "m", "manager");
    expect(lines()[1]).toEqual(["customsStatusByDocuments", "Customs Cleared/Released", "Paperwork Verification Pending"]);
  });

  it("keeps an approval that went with the document's new type, and one that was deleted", async () => {
    await attachmentService.classify(SHIPMENT, DOC, "c1", "Packing list", "m", "manager");
    expect(lines()[0]).toEqual(["documentReview", "invoice.pdf (Commercial Invoice): approved by Petr Celník on 06.11.2026 11:00", "invoice.pdf (Packing list): waiting for review"]);
    audit.create.mockClear();
    changeRequests.closeOfDeleted.mockResolvedValue([{ newStorageKey: "new" }]);
    await attachmentService.delete(SHIPMENT, DOC, "c1", "m");
    expect(lines()).toEqual([["documentDeleted", expect.stringContaining("invoice.pdf (Commercial Invoice): approved by Petr Celník"), null]]);
    // The request to change it ends too: nothing is left to change.
    expect(changeRequests.closeOfDeleted).toHaveBeenCalledWith(TX, DOC, "c1", expect.objectContaining({ decidedByName: "Marie Malá", comment: selfClosedComment("Closed by itself: Marie Malá deleted the document meanwhile") }));
  });

  it("has no line for a document nobody approved, nor for a type put on one not judged", async () => {
    repo.softDeleteForCompany.mockImplementation(async () => row(pending));
    repo.getForShipment.mockResolvedValue(row(pending));
    await attachmentService.delete(SHIPMENT, DOC, "c1", "m");
    await attachmentService.classify(SHIPMENT, DOC, "c1", "Packing list", "m", "user");
    expect(audit.create).not.toHaveBeenCalled();
  });
});

describe("two people judging one document at once", () => {
  it("does not let the second write over a verdict they had not seen, and says whose it is", async () => {
    await expect(attachmentService.review(SHIPMENT, DOC, "c1", "declined", "Blurred", "m", "manager", "")).rejects.toMatchObject({
      code: "aborted",
      message: expect.stringContaining("Petr Celník has approved it"),
    });
    expect(repo.updateReview).not.toHaveBeenCalled();
    expect(audit.create).not.toHaveBeenCalled();
  });

  it("leaves the first name on a verdict given twice, and lets one through that was seen", async () => {
    await expect(attachmentService.review(SHIPMENT, DOC, "c1", "approved", "", "m", "manager", "")).resolves.toMatchObject({ customsReviewedByName: "Petr Celník" });
    expect(repo.updateReview).not.toHaveBeenCalled();
    await expect(attachmentService.review(SHIPMENT, DOC, "c1", "declined", "Blurred", "m", "manager", "approved")).resolves.toMatchObject({ customsStatus: "declined", customsReviewedByName: "Marie Malá" });
  });
});

describe("what customs may be told", () => {
  it("is a reason, always given and of at most 1,000 characters", async () => {
    // Without one operations saw only "Declined", not what to fix (system-31 fault 41).
    await expect(attachmentService.review(SHIPMENT, DOC, "c1", "declined", "  ", "m", "manager")).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(attachmentService.review(SHIPMENT, DOC, "c1", "declined", "x".repeat(1001), "m", "manager")).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(attachmentService.review(SHIPMENT, DOC, "c1", "declined", "x".repeat(1000), "m", "manager")).resolves.toMatchObject({ customsStatus: "declined" });
  });

  it("is a verdict only on a document customs reviews; an old one can still be taken back", async () => {
    for (const documentType of ["Bill of Lading", ""]) {
      repo.getForShipment.mockResolvedValue(row({ documentType, customsStatus: "" }));
      await expect(attachmentService.review(SHIPMENT, DOC, "c1", "approved", "", "m", "manager")).rejects.toMatchObject({ code: "failed_precondition" });
    }
    repo.getForShipment.mockResolvedValue(row({ documentType: "Bill of Lading" }));
    await expect(attachmentService.review(SHIPMENT, DOC, "c1", "", "", "m", "manager")).resolves.toMatchObject({ customsStatus: "" });
  });
});
