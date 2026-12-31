import { beforeEach, describe, expect, it, vi } from "vitest";

// Fault 230: the void of an export box's close left the seal it had sent on the Master Job. The container is
// one row kept in memory here: no database, no Encore runtime. (Against the database: tests/containerSeam.)
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock("encore.dev/config", () => ({ secret: () => () => "test-secret" }));
vi.mock("encore.dev/pubsub", () => ({ Topic: class { publish = vi.fn(); } }));
vi.mock("~encore/auth", () => ({ getAuthData: () => null }));
const { sealBack, boxes } = vi.hoisted(() => ({ sealBack: vi.fn(), boxes: vi.fn() }));
vi.mock("~encore/clients", () => ({ shipments: { _internalMasterJobSealBack: sealBack, _internalMasterJobBoxes: boxes } }));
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
  boxes.mockReset().mockResolvedValue({ masterJobs: [] });
  box.row = { id: BOX, number: "MSCU6119027", direction: "Loading", masterJobId: MJ, seal: "S1", masterSealSent: "S1", closedAt: new Date("2026-12-28T08:00:00Z"), closedBy: "Eva", gateOutAt: null, events: [] };
  vi.spyOn(containerService, "detail").mockResolvedValue({} as never);
});

describe("the void of an export box's close", () => {
  it("takes the seal it sent off the master job, and says so in the history", async () => {
    sealBack.mockResolvedValue({ mczNumber: "MCZ1", previous: "S1", onShipments: [] });
    expect((await voidClose()).notice).toBe("Seal S1 taken off master job MCZ1: the close was voided.");
    expect(sealBack).toHaveBeenCalledExactlyOnceWith({ masterJobId: MJ, containerNumber: "MSCU6119027", seal: "S1", takeOff: true });
    expect(box.row).toMatchObject({ closedAt: null, masterSealSent: "" });
    expect(lastEvent()).toMatchObject({ kind: "sealTakenOff", label: "Seal S1 taken off master job MCZ1" });
  });

  // M-20c: the voided close left its seal in the register.
  it("puts back the seal the register had before the close, but not over one typed since or a close that did not keep it", async () => {
    sealBack.mockResolvedValue({ mczNumber: "MCZ1", previous: "S1", onShipments: [] });
    const closedWith = (seal: string, close: object) => (box.row = { ...box.row, seal, closedAt: new Date("2026-12-28T08:00:00Z"), events: [{ kind: "close", ...close }] });
    const label = "Stuffing closed — seal S1";
    closedWith("S1", { label, previous: "" });
    await voidClose();
    expect(box.row).toMatchObject({ closedAt: null, seal: "" });
    closedWith("TYPED", { label, previous: "" });
    await voidClose();
    expect(box.row.seal).toBe("TYPED");
    closedWith("S1", { label });
    await voidClose();
    expect(box.row.seal).toBe("S1");
  });

  it("says in the history when another seal was typed on the master job since: it stays", async () => {
    sealBack.mockResolvedValue({ mczNumber: "MCZ1", previous: "TYPED", onShipments: [] });
    expect((await voidClose()).notice).toBe("Seal S1 is no longer on master job MCZ1: it holds TYPED, which stays.");
    expect(lastEvent()).toMatchObject({ label: "Seal S1 is no longer on master job MCZ1", detail: "it holds TYPED, which stays" });
  });

  // Test run MJ31, fault 8: the number was changed after the close, and the seal stays on the line of the old one.
  it("does not call the seal gone while the master job has it under the container's old number, and says where", async () => {
    sealBack.mockResolvedValue({ mczNumber: "MCZ1", previous: "", onShipments: [] });
    boxes.mockResolvedValue({ masterJobs: [{ id: MJ, mczNumber: "MCZ1", containers: [{ containerNumber: "TEMU7150522", sealNumber: "S1" }] }] });
    expect((await voidClose()).notice).toBe("The seal S1 was not taken off the master job: it is there under container TEMU7150522 — clear it on the master job's container line by hand.");
    expect(lastEvent()).toMatchObject({ kind: "sealNotTakenOff" });
    expect(box.row).toMatchObject({ closedAt: null, masterSealSent: "S1" });
  });

  it("says only that it is not on this container when it is nowhere on the master job", async () => {
    sealBack.mockResolvedValue({ mczNumber: "MCZ1", previous: "", onShipments: [] });
    expect((await voidClose()).notice).toBe("Seal S1 is not on container MSCU6119027 of master job MCZ1.");
    expect(lastEvent()).toMatchObject({ kind: "sealTakenOff", label: "Seal S1 is not on container MSCU6119027 of master job MCZ1" });
  });

  it("leaves the seal the office had typed before the warehouse sent the same one, and still knows it when closed again", async () => {
    box.row = { ...box.row, masterSealSent: "", closedAt: null, seal: "S1" };
    const close = async (previous: string) => {
      box.row.closedAt = new Date();
      sealBack.mockResolvedValueOnce({ mczNumber: "MCZ1", previous, onShipments: [] });
      await containerService.sendSealBack(BOX, COMPANY, USER);
      sealBack.mockClear();
    };
    const voidFinds = async (previous: string) => {
      sealBack.mockResolvedValueOnce({ mczNumber: "MCZ1", previous, onShipments: [] });
      return (await voidClose()).notice;
    };
    await close("S1");
    expect(lastEvent()).toMatchObject({ kind: "sealSentBack", previous: "S1", container: "MSCU6119027" });
    expect(await voidFinds("S1")).toBe("Seal S1 stays on master job MCZ1: it was there before the close, which was voided.");
    expect(sealBack).toHaveBeenCalledExactlyOnceWith({ masterJobId: MJ, containerNumber: "MSCU6119027", seal: "S1", takeOff: true, back: { seal: "S1", onShipments: [] } });
    expect(box.row).toMatchObject({ closedAt: null, masterSealSent: "" });
    expect(lastEvent()).toMatchObject({ kind: "sealTakenOff", label: "Seal S1 stays on master job MCZ1", detail: "it was there before the close, which was voided" });
    // Corrected on the master job since: it is not said to be there.
    await close("S1");
    expect(await voidFinds("Z9")).toBe("Seal S1 is no longer on master job MCZ1: it holds Z9, which stays.");
    await close("S1");
    sealBack.mockRejectedValueOnce(new Error("down"));
    expect((await voidClose()).notice).toBe("The seal S1 was not taken off the master job: the master job could not be reached — it was there before the close, so it can stay.");
    await close("S1");
    await voidFinds("S1");
    sealBack.mockClear();
    // Taken off the line by the office meanwhile, the next close writes it there: that one is the close's.
    await close("");
    await close("S1");
    sealBack.mockResolvedValueOnce({ mczNumber: "MCZ1", previous: "S1", onShipments: [] });
    await voidClose();
    expect(sealBack).toHaveBeenCalledExactlyOnceWith({ masterJobId: MJ, containerNumber: "MSCU6119027", seal: "S1", takeOff: true });
  });

  // MJ31 fault 72: the close wrote its seal over the office's, and its void left none at all.
  it("puts back the seal the office had there before the close, and the ones its shipments had otherwise", async () => {
    box.row = { ...box.row, masterSealSent: "", events: [] };
    const H1 = "44444444-4444-4444-8444-444444444444";
    sealBack.mockResolvedValueOnce({ mczNumber: "MCZ1", previous: "O1", onShipments: [{ shipmentId: H1, seal: "H1" }] });
    await containerService.sendSealBack(BOX, COMPANY, USER);
    expect(lastEvent()).toMatchObject({ kind: "sealSentBack", previous: "O1", previousOnShipments: [{ shipmentId: H1, seal: "H1" }] });
    // Corrected after the close and sent again: it found the close's own seal, so the office's is still O1.
    box.row = { ...box.row, seal: "S2" };
    sealBack.mockResolvedValueOnce({ mczNumber: "MCZ1", previous: "S1", onShipments: [] });
    await containerService.sendSealBack(BOX, COMPANY, USER);
    sealBack.mockResolvedValueOnce({ mczNumber: "MCZ1", previous: "S2", onShipments: [{ shipmentId: H1, seal: "H1" }] });
    expect((await voidClose()).notice).toBe("Seal S2 taken off master job MCZ1: O1, there before the close, is back; one shipment has its own seal back.");
    expect(sealBack).toHaveBeenLastCalledWith({ masterJobId: MJ, containerNumber: "MSCU6119027", seal: "S2", takeOff: true, back: { seal: "O1", onShipments: [{ shipmentId: H1, seal: "H1" }] } });
    expect(box.row).toMatchObject({ closedAt: null, masterSealSent: "" });
    expect(lastEvent()).toMatchObject({ kind: "sealTakenOff", label: "Seal S2 taken off master job MCZ1", detail: "O1, there before the close, is back; one shipment has its own seal back" });
  });

  // Check before the commit: the number corrected after the close, on the line that got the seal by mistake.
  it("takes the seal off the line of the number the container had before, with the office's back there", async () => {
    box.row = { ...box.row, masterSealSent: "", events: [], number: "TEMU7150522" };
    sealBack.mockResolvedValueOnce({ mczNumber: "MCZ1", previous: "O1", onShipments: [] });
    await containerService.sendSealBack(BOX, COMPANY, USER);
    // Voided with the number corrected only here: the seal was never sent under the new one.
    const sent = box.row;
    box.row = { ...sent, number: "MSCU6119027" };
    sealBack.mockClear();
    sealBack.mockResolvedValueOnce({ mczNumber: "MCZ1", previous: "", onShipments: [] }).mockResolvedValueOnce({ mczNumber: "MCZ1", previous: "S1", onShipments: [] });
    expect((await voidClose()).notice).toBe("Seal S1 taken off master job MCZ1: O1 is back on container TEMU7150522, its number before.");
    expect(sealBack.mock.calls.map((c) => (c as unknown[])[0])).toEqual([
      { masterJobId: MJ, containerNumber: "MSCU6119027", seal: "S1", takeOff: true, back: { seal: "O1", onShipments: [] } },
      { masterJobId: MJ, containerNumber: "TEMU7150522", seal: "S1", takeOff: true, back: { seal: "O1", onShipments: [] } },
    ]);
    // Sent again under the new number: it comes off the old line at once, and the void puts nothing of that line on this one.
    box.row = { ...sent, number: "MSCU6119027" };
    sealBack.mockClear();
    sealBack.mockResolvedValueOnce({ mczNumber: "MCZ1", previous: "", onShipments: [] }).mockResolvedValueOnce({ mczNumber: "MCZ1", previous: "S1", onShipments: [] });
    await containerService.sendSealBack(BOX, COMPANY, USER);
    expect(lastEvent()).toMatchObject({ kind: "sealSentBack", container: "MSCU6119027", detail: "O1 is back on container TEMU7150522, its number before" });
    sealBack.mockClear();
    sealBack.mockResolvedValueOnce({ mczNumber: "MCZ1", previous: "S1", onShipments: [] }).mockResolvedValueOnce({ mczNumber: "MCZ1", previous: "O1", onShipments: [] });
    expect((await voidClose()).notice).toBe("Seal S1 taken off master job MCZ1: the close was voided.");
    expect((sealBack.mock.calls as unknown[][])[0]![0]).toEqual({ masterJobId: MJ, containerNumber: "MSCU6119027", seal: "S1", takeOff: true });
  });

  it("keeps the office's seal when the master job's line got the corrected number too: it is the same line", async () => {
    box.row = { ...box.row, masterSealSent: "", events: [], number: "TEMU7150522" };
    sealBack.mockResolvedValueOnce({ mczNumber: "MCZ1", previous: "O1", onShipments: [] });
    await containerService.sendSealBack(BOX, COMPANY, USER);
    box.row = { ...box.row, number: "MSCU6119027" };
    sealBack.mockResolvedValueOnce({ mczNumber: "MCZ1", previous: "S1", onShipments: [] }).mockResolvedValueOnce({ mczNumber: "MCZ1", previous: "", onShipments: [] });
    await containerService.sendSealBack(BOX, COMPANY, USER);
    sealBack.mockResolvedValueOnce({ mczNumber: "MCZ1", previous: "S1", onShipments: [] }).mockResolvedValueOnce({ mczNumber: "MCZ1", previous: "", onShipments: [] });
    expect((await voidClose()).notice).toBe("Seal S1 taken off master job MCZ1: O1, there before the close, is back.");
  });

  it("says what is left to do by hand on the old number's line when that one can't be reached", async () => {
    const sent = { kind: "sealSentBack", label: "Seal S1 sent to master job MCZ1", at: "", by: "", previous: "O1", container: "TEMU7150522" };
    box.row = { ...box.row, events: [sent] };
    sealBack.mockResolvedValueOnce({ mczNumber: "MCZ1", previous: "", onShipments: [] }).mockRejectedValueOnce(new Error("down"));
    expect((await voidClose()).notice).toBe(
      "The seal S1 was not taken off the master job: the master job could not be reached for the container's number before — S1 may still be on container TEMU7150522, its number before: put O1 back there by hand.",
    );
    expect(box.row.masterSealSent).toBe("S1");
  });

  it("does not take the close's own seal for the office's when the first send's answer was lost", async () => {
    box.row = { ...box.row, masterSealSent: "", events: [] };
    sealBack.mockRejectedValueOnce(new Error("no answer"));
    expect(await containerService.sealToMasterJob(BOX, COMPANY, USER)).toMatch(/could not be reached/);
    sealBack.mockResolvedValueOnce({ mczNumber: "MCZ1", previous: "S1", onShipments: [] });
    await containerService.sendSealBack(BOX, COMPANY, USER);
    sealBack.mockResolvedValueOnce({ mczNumber: "MCZ1", previous: "S1", onShipments: [] });
    expect((await voidClose()).notice).toBe("Seal S1 taken off master job MCZ1: the close was voided.");
    expect(sealBack).toHaveBeenLastCalledWith({ masterJobId: MJ, containerNumber: "MSCU6119027", seal: "S1", takeOff: true });
  });

  it("says which seal to put back by hand when the master job can't be reached", async () => {
    box.row = { ...box.row, events: [{ kind: "sealSentBack", label: "Seal S1 sent to master job MCZ1", at: "", by: "", previous: "O1" }] };
    sealBack.mockRejectedValueOnce(new Error("down"));
    expect((await voidClose()).notice).toBe("The seal S1 was not taken off the master job: the master job could not be reached — put O1 back on the master job's container line by hand.");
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
      return { mczNumber: "MCZ1", previous: "S1", onShipments: [] };
    });
    sealBack.mockResolvedValueOnce({ mczNumber: "MCZ1", previous: "", onShipments: [] });
    await voidClose();
    expect(sealBack).toHaveBeenLastCalledWith({ masterJobId: MJ, containerNumber: "MSCU6119027", seal: "S1" });
    expect(box.row.masterSealSent).toBe("S1");
  });

  it("takes off a seal that was still on its way when the close was voided", async () => {
    box.row.masterSealSent = "";
    sealBack.mockImplementationOnce(async () => {
      box.row.closedAt = null;
      return { mczNumber: "MCZ1", previous: "", onShipments: [] };
    });
    sealBack.mockResolvedValueOnce({ mczNumber: "MCZ1", previous: "S1", onShipments: [] });
    expect(await containerService.sealToMasterJob(BOX, COMPANY, USER)).toBe("");
    expect(sealBack).toHaveBeenLastCalledWith({ masterJobId: MJ, containerNumber: "MSCU6119027", seal: "S1", takeOff: true });
    expect(box.row.masterSealSent).toBe("");
  });
});
