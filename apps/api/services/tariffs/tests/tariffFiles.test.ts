import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/clients", () => ({ customers: { _internalCompaniesWithRole: vi.fn() } }));
vi.mock("../../../lib/userNames", () => ({ userRefs: vi.fn(async () => new Map([["user-1", { name: "Jana Nová" }]])) }));
vi.mock("../storage/tariffFileBucket", () => ({ tariffFileBucket: { upload: vi.fn(), remove: vi.fn(async () => undefined) } }));
vi.mock("../db/db", () => ({ db: {} }));

import log from "encore.dev/log";
import { customers } from "~encore/clients";
import { tariffRepository } from "../repositories/tariff.repository";
import {
  approveVersion,
  changesOf,
  offeringSuppliers,
  refuseSameFile,
  saveDraft,
  supplierGlance,
  supplierTariffs,
  updateTariff,
  uploadedFile,
  type UploadTarget,
} from "../services/tariffFiles";
import { tariffFileBucket } from "../storage/tariffFileBucket";

const COMPANY = "company-1";
const ACTOR = { userID: "user-1", companyID: COMPANY, role: "manager" };
const TARIFF = "55555555-5555-4555-8555-555555555555";
const VERSION = "44444444-4444-4444-8444-444444444444";
const supplier = (id: string, over: object = {}) => ({ id, companyName: id, ico: "", dic: "", city: "", country: "CZ", rating: null, ratingReason: "", inUse: true, approvalStatus: "", ...over });
const all = [supplier("Metrans"), supplier("Idle", { inUse: false }), supplier("New", { approvalStatus: "pending" })];

const withRole = vi.mocked(customers._internalCompaniesWithRole);
const file = { fileName: "26 Rail.xlsx", bytes: Buffer.from("abc") };
const SHA = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

beforeEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  // As the Customer Database answers: the whole list without those waiting for approval, by id any of them.
  withRole.mockImplementation(async ({ ids }) => ({ companies: all.filter((c) => (ids ? ids.includes(c.id) : c.approvalStatus === "")) }));
});

describe("suppliers", () => {
  it("not in use or not approved are held back from offers", async () => {
    const { offering, held } = await offeringSuppliers("rail", ["Metrans", "Idle", "New"]);
    expect(offering.map((c) => c.id)).toEqual(["Metrans"]);
    expect(held.map((c) => c.id)).toEqual(["Idle", "New"]);
    // A declined one is asked for too, to say why it is not offered.
    expect(withRole).toHaveBeenCalledWith({ role: "rail_operator", ids: ["Metrans", "Idle", "New"], declinedToo: true });
  });

  it("are all listed when they have a tariff, a tariff without any version left out", async () => {
    const tariff = (id: string, supplierCustomerId: string) => ({ id, supplierCustomerId, mode: "rail", ports: ["DEHAM"], directions: ["import"], freightModes: [] }) as never;
    vi.spyOn(tariffRepository, "list").mockResolvedValue([tariff("t1", "New"), tariff("t2", "Metrans")]);
    vi.spyOn(tariffRepository, "versionsOf").mockResolvedValue([{ id: "v1", tariffId: "t1", status: "draft" } as never]);
    const listed = await supplierTariffs(COMPANY, "rail");
    expect(listed.map((s) => [s.company.id, s.tariffs.length])).toEqual([["Idle", 0], ["Metrans", 0], ["New", 1]]);
    expect(supplierGlance(listed[0]!, "2026-12-24")).toMatchObject({ inUse: false, approvalStatus: "" });
    expect(supplierGlance(listed[2]!, "2026-12-24")).toMatchObject({ inUse: true, approvalStatus: "pending", draftCount: 1 });
  });
});

describe("an uploaded file", () => {
  const named = (fileName: string) => uploadedFile({ fileName, fileBase64: "YWJj" }).fileName;

  it("keeps the ending of a long name, and no control characters", () => {
    expect(named(`${"a".repeat(300)}.xlsx`)).toBe(`${"a".repeat(195)}.xlsx`);
    expect(named(" ceník\u0000.csv ")).toBe("ceník.csv");
  });

  it("the supplier's tariffs already have is refused by name, unless it is wanted", async () => {
    const same = vi.spyOn(tariffRepository, "sameFile").mockResolvedValue({ tariffName: "Hamburg", versionNo: 2, status: "active", createdAt: new Date("2026-12-24T13:05:00Z"), createdBy: "Jana Nová" });
    const target = { supplier: all[0], tariff: null, mode: "rail" } as UploadTarget;
    await expect(refuseSameFile(COMPANY, target, file)).rejects.toMatchObject({ code: "already_exists", message: 'This file is already uploaded: version 2 of "Hamburg", 24.12.2026 14:05 by Jana Nová.' });
    expect(same).toHaveBeenCalledWith(COMPANY, "Metrans", "rail", SHA);
    same.mockClear();
    await refuseSameFile(COMPANY, target, file, true);
    expect(same).not.toHaveBeenCalled();
  });

  it("the database refuses is told and logged without the prices, and not kept", async () => {
    const refused = Object.assign(new Error('Failed query: insert ... params: 1691'), { cause: Object.assign(new Error("bad 1691"), { code: "22P05", detail: "1691", table: "rail_rate" }) });
    const create = vi.spyOn(tariffRepository, "createDraft").mockRejectedValue(refused);
    await expect(saveDraft(ACTOR, file, { tariffId: TARIFF }, {} as never, [], { allowSameFile: true })).rejects.toMatchObject({ code: "unavailable", message: expect.not.stringContaining("1691") });
    expect(create.mock.calls[0]![4]).toEqual({ allowSameFile: true });
    expect(log.error).toHaveBeenCalledWith(expect.any(String), { code: "22P05", table: "rail_rate", column: "", constraint: "" });
    expect(tariffFileBucket.remove).toHaveBeenCalled();
  });
});

describe("changing a tariff", () => {
  const tariff = (supplierCustomerId: string) => ({ id: TARIFF, mode: "rail", supplierCustomerId }) as never;

  it("is refused for a company that is no supplier of the kind any more", async () => {
    vi.spyOn(tariffRepository, "get").mockResolvedValue(tariff("Gone"));
    vi.spyOn(tariffRepository, "getVersion").mockResolvedValue({ id: VERSION, tariffId: TARIFF } as never);
    const approve = vi.spyOn(tariffRepository, "approve");
    const update = vi.spyOn(tariffRepository, "update");
    const refusal = { code: "failed_precondition", message: "This company is not a rail operator in the Customer Database, so its tariffs are not used" };
    await expect(approveVersion(ACTOR, VERSION)).rejects.toMatchObject(refusal);
    await expect(updateTariff(ACTOR, TARIFF, "rail", { name: "X" })).rejects.toMatchObject(refusal);
    expect(approve).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("hands on who makes it and what the page showed", async () => {
    vi.spyOn(tariffRepository, "get").mockResolvedValue(tariff("Metrans"));
    const update = vi.spyOn(tariffRepository, "update").mockResolvedValue(tariff("Metrans"));
    await updateTariff(ACTOR, TARIFF, "rail", { name: "X" }, "2026-12-24T13:05:00.000Z");
    expect(update).toHaveBeenCalledWith(COMPANY, TARIFF, { name: "X" }, { userId: "user-1", name: "Jana Nová" }, "2026-12-24T13:05:00.000Z");
  });

  it("is listed by tariff", async () => {
    vi.spyOn(tariffRepository, "changesOf").mockResolvedValue([{ tariffId: TARIFF, versionId: null, createdAt: new Date("2026-12-24T13:05:00Z"), changedBy: "Jana Nová", what: "Name: A → B" } as never]);
    const changes = await changesOf(COMPANY, [TARIFF, "other"]);
    expect(changes.get(TARIFF)).toEqual([{ at: "2026-12-24T13:05:00.000Z", by: "Jana Nová", what: "Name: A → B", versionId: null }]);
    expect(changes.get("other")).toEqual([]);
  });
});
