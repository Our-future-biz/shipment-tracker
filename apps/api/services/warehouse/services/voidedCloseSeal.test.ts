import { beforeEach, describe, expect, it, vi } from "vitest";

// Fault 230: the void of an export box's close left the seal it had sent on the Master Job. The container is
// one row kept in memory here: no database, no Encore runtime. (Against the database: tests/containerSeam.)
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock("encore.dev/config", () => ({ secret: () => () => "test-secret" }));
vi.mock("encore.dev/pubsub", () => ({ Topic: class { publish = vi.fn(); } }));
vi.mock("~encore/auth", () => ({ getAuthData: () => null }));
const { sealBack } = vi.hoisted(() => ({ sealBack: vi.fn() }));
vi.mock("~encore/clients", () => ({ shipments: { _internalMasterJobSealBack: sealBack } }));
vi.mock("../db/db", () => ({ db: { transaction: async (fn: (tx: unknown) => unknown) => fn({}) } }));
vi.mock("./users", () => ({ userName: vi.fn(async () => "Eva"), isManager: (role: string) => role === "manager" }));
const box = vi.hoisted(() => ({ row: {} as Record<string, unknown> }));
vi.mock("../repositories/warehouseRecords.repository", () => ({
  dockSlotRepository: {},
  containerPositionRepository: { listForContainers: vi.fn(async () => []) },
  containerRepository: {
    lock: vi.fn(async () => ({ ...box.row })),
    findById: vi.fn(async () => ({ ...box.row })),
    // Its one condition that matters here: what clears the sent seal asks for a box still open.
    conditionalUpdate: vi.fn(async (_tx: unknown, _id: string, _company: string, set: Record<string, unknown>, events: unknown[]) => {
      if (set.masterSealSent === "" && box.row.closedAt) return null;
      box.row = { ...box.row, ...set, events: [...(box.row.events as unknown[]), ...events] };
      return { ...box.row };
    }),
  },
}));

import { APIError } from "encore.dev/api";
import { containerService } from "./container.service";

const COMPANY = "c0c0c0c0-0000-4000-8000-000000000000";
const BOX = "33333333-3333-4333-8333-333333333333";
const MJ = "11111111-1111-4111-8111-111111111111";
const USER = "0d5f0a43-52a1-4d0e-9a39-0c6f3b1f6a02";
const voidClose = () => containerService.voidStamp(BOX, COMPANY, USER, "manager", "close", "one more house");
const lastEvent = () => (box.row.events as { kind: string; label: string; detail?: string }[]).at(-1);

beforeEach(() => {
  sealBack.mockReset();
  box.row = { id: BOX, number: "MSCU6119027", direction: "Loading", masterJobId: MJ, seal: "S1", masterSealSent: "S1", closedAt: new Date("2026-12-28T08:00:00Z"), closedBy: "Eva", gateOutAt: null, events: [] };
  vi.spyOn(containerService, "detail").mockResolvedValue({} as never);
});

describe("the void of an export box's close", () => {
  it("takes the seal it sent off the master job, and says so in the history", async () => {
    sealBack.mockResolvedValue({ mczNumber: "MCZ1", previous: "S1" });
    expect((await voidClose()).notice).toBe("");
    expect(sealBack).toHaveBeenCalledExactlyOnceWith({ masterJobId: MJ, containerNumber: "MSCU6119027", seal: "S1", takeOff: true });
    expect(box.row).toMatchObject({ closedAt: null, masterSealSent: "" });
    expect(lastEvent()).toMatchObject({ kind: "sealTakenOff", label: "Seal S1 taken off master job MCZ1" });
  });

  it("says in the history when another seal was typed on the master job since: it stays", async () => {
    sealBack.mockResolvedValue({ mczNumber: "MCZ1", previous: "TYPED" });
    expect((await voidClose()).notice).toBe("");
    expect(lastEvent()).toMatchObject({ label: "Seal S1 is no longer on master job MCZ1", detail: "it holds TYPED, which stays" });
  });

  it("leaves the seal the office had typed before the warehouse sent the same one, and still knows it when closed again", async () => {
    box.row = { ...box.row, masterSealSent: "", closedAt: null, seal: "S1" };
    const close = async (previous: string) => {
      box.row.closedAt = new Date();
      sealBack.mockResolvedValueOnce({ mczNumber: "MCZ1", previous });
      await containerService.sendSealBack(BOX, COMPANY, USER);
      sealBack.mockClear();
    };
    await close("S1");
    expect(lastEvent()).toMatchObject({ kind: "sealSentBack", previous: "S1" });
    expect((await voidClose()).notice).toBe("");
    expect(sealBack).not.toHaveBeenCalled();
    expect(box.row).toMatchObject({ closedAt: null, masterSealSent: "" });
    expect(lastEvent()).toMatchObject({ kind: "sealTakenOff", label: "Seal S1 stays on the master job", detail: "it was there before the close, which was voided" });
    await close("S1");
    await voidClose();
    expect(sealBack).not.toHaveBeenCalled();
    // Taken off the line by the office meanwhile, the next close writes it there: that one is the close's.
    await close("");
    await close("S1");
    sealBack.mockResolvedValueOnce({ mczNumber: "MCZ1", previous: "S1" });
    await voidClose();
    expect(sealBack).toHaveBeenCalledExactlyOnceWith({ masterJobId: MJ, containerNumber: "MSCU6119027", seal: "S1", takeOff: true });
  });

  it("asks nothing of Shipments when no seal was sent, or for a box made by hand", async () => {
    box.row.masterSealSent = "";
    await voidClose();
    box.row = { ...box.row, masterSealSent: "S1", masterJobId: null, closedAt: new Date() };
    await voidClose();
    expect(sealBack).not.toHaveBeenCalled();
  });

  it("is done all the same when the master job can't be reached or is gone, with what to do", async () => {
    sealBack.mockRejectedValueOnce(new Error("down"));
    expect((await voidClose()).notice).toBe("The seal S1 was not taken off the master job: the master job could not be reached — clear it on the master job's container line by hand.");
    expect(box.row).toMatchObject({ closedAt: null, masterSealSent: "S1" });
    expect(lastEvent()).toMatchObject({ kind: "sealNotTakenOff" });
    box.row.closedAt = new Date();
    sealBack.mockRejectedValueOnce(APIError.notFound("Master job not found"));
    expect((await voidClose()).notice).toMatch(/not found \(it may have been deleted\) — clear it on the houses' shipments by hand\.$/);
  });

  it("puts the seal back when the box is closed again with it meanwhile", async () => {
    sealBack.mockImplementationOnce(async () => {
      box.row.closedAt = new Date();
      return { mczNumber: "MCZ1", previous: "S1" };
    });
    sealBack.mockResolvedValueOnce({ mczNumber: "MCZ1", previous: "" });
    await voidClose();
    expect(sealBack).toHaveBeenLastCalledWith({ masterJobId: MJ, containerNumber: "MSCU6119027", seal: "S1" });
    expect(box.row.masterSealSent).toBe("S1");
  });

  it("takes off a seal that was still on its way when the close was voided", async () => {
    box.row.masterSealSent = "";
    sealBack.mockImplementationOnce(async () => {
      box.row.closedAt = null;
      return { mczNumber: "MCZ1", previous: "" };
    });
    sealBack.mockResolvedValueOnce({ mczNumber: "MCZ1", previous: "S1" });
    expect(await containerService.sealToMasterJob(BOX, COMPANY, USER)).toBe("");
    expect(sealBack).toHaveBeenLastCalledWith({ masterJobId: MJ, containerNumber: "MSCU6119027", seal: "S1", takeOff: true });
    expect(box.row.masterSealSent).toBe("");
  });
});
