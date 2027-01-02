import { beforeEach, describe, expect, it, vi } from "vitest";

// What Co-Loading reads of our own warehouse (Owl Council 2, T14; Test Council S5-Q4 (b)), against a stand-in for
// Warehouse: shown, and an empty,
// unshown answer - logged - when the warehouse does not answer: a page never fails for it.
const warehouse = vi.hoisted(() => ({ _internalWarehouseStates: vi.fn(), _internalWarehouseBoxes: vi.fn(), _internalMasterJobBoxesStanding: vi.fn() }));
const logged = vi.hoisted(() => ({ warn: vi.fn() }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: logged }));
vi.mock("~encore/auth", () => ({ getAuthData: vi.fn() }));
vi.mock("~encore/clients", () => ({ warehouse }));

import { boxStripped, hubBoxesOf, warehouseStatesOf, warehouseVgmOf } from "../../services/coLoadingWarehouseFacts";

const [A, B] = ["00000000-0000-4000-8000-0000000000a1", "00000000-0000-4000-8000-0000000000b2"];
const state = (shipmentId: string, more = {}) => ({
  shipmentId,
  state: "received",
  waitingFor: ["B/L"],
  movementId: "m-1",
  ref: "WCZ2026112601",
  at: "2026-11-26T08:00:00.000Z",
  shortColli: 0,
  more: 0,
  measured: { weighedKg: 1200, weighedVariancePct: 2, weighedFlagged: false, remeasured: null },
  storage: null,
  box: null,
  stillAtHub: false,
  payment: "not_asked",
  collection: "customer",
  ...more,
});
const box = { masterJobId: "mj-1", number: "MSCU6119027", vgmSent: { kg: 4442, by: "Eva", at: "2026-11-26T13:05:00.000Z" }, sentDiffers: true, nowKg: 4500, gateOutAt: null };

beforeEach(() => {
  vi.clearAllMocks();
  warehouse._internalWarehouseStates.mockResolvedValue({ states: [state(A)], tolerancePct: 7 });
  warehouse._internalWarehouseBoxes.mockResolvedValue({ boxes: [box] });
});

describe("the Warehouse column", () => {
  it("shows the column to a user of a company that never had a switch", async () => {
    expect(await warehouseStatesOf([A, B, A])).toEqual({ shown: true, states: [state(A)], tolerancePct: 7 });
    expect(warehouse._internalWarehouseStates).toHaveBeenCalledWith({ shipmentIds: [A, B] });
  });

  it("is left out, logged, when the warehouse does not answer, and asks nothing for no shipments", async () => {
    warehouse._internalWarehouseStates.mockRejectedValue(new Error("unavailable"));
    expect(await warehouseStatesOf([A])).toEqual({ shown: false, states: [], tolerancePct: 5 });
    expect(logged.warn).toHaveBeenCalledTimes(1);
    warehouse._internalWarehouseStates.mockClear();
    expect(await warehouseStatesOf([])).toEqual({ shown: false, states: [], tolerancePct: 5 });
    expect(warehouse._internalWarehouseStates).not.toHaveBeenCalled();
  });
});

describe("the VGM of a Master Job's boxes", () => {
  it("gives each box with the VGM as sent, and whether it is to be sent again", async () => {
    expect(await warehouseVgmOf("mj-1")).toEqual({ shown: true, boxes: [{ number: "MSCU6119027", vgmSent: box.vgmSent, sentDiffers: true, nowKg: 4500, gateOutAt: null }] });
    expect(warehouse._internalWarehouseBoxes).toHaveBeenCalledWith({ masterJobIds: ["mj-1"] });
  });

  it("shows nothing - logged - when the warehouse does not answer", async () => {
    warehouse._internalWarehouseBoxes.mockRejectedValue(new Error("unavailable"));
    expect(await warehouseVgmOf("mj-1")).toEqual({ shown: false, boxes: [] });
    expect(logged.warn).toHaveBeenCalledTimes(1);
  });
});

describe("whether the box was stripped at our hub (Council Outlay 19, K3)", () => {
  const box = (status: string, more = {}) => ({ kind: "import", status, houses: 3, housesDone: 3, ...more });
  const said = (boxes: object[]) => warehouse._internalMasterJobBoxesStanding.mockResolvedValue({ boxes });

  it("is so once each of its containers is, and not before", async () => {
    said([box("Stripped"), box("Gone out")]);
    expect(await boxStripped("m-1", 2)).toBe(true);
    said([box("Stripped"), box("Stripping", { housesDone: 1 })]);
    expect(await boxStripped("m-1", 2)).toBe(false);
    // One of two not made in the warehouse yet; gone out again unopened; an export box; none at all.
    for (const [boxes, count] of [[[box("Stripped")], 2], [[box("Gone out", { housesDone: 0 })], 1], [[box("Stripped", { kind: "export" })], 1], [[], 1]] as const) {
      said([...boxes]);
      expect(await boxStripped("m-1", count)).toBe(false);
    }
  });

  it("is not known, and nothing is offered, when the warehouse does not answer", async () => {
    warehouse._internalMasterJobBoxesStanding.mockRejectedValue(new Error("down"));
    expect(await boxStripped("m-1", 1)).toBe(false);
  });
});

describe("the box at our hub, for the Master Job card (Council Outlay 19, W6)", () => {
  it("gives the containers of the service's direction; null for none, and - logged - when the warehouse does not answer", async () => {
    const boxes = [{ id: "b1", kind: "import" }, { id: "b2", kind: "export" }];
    warehouse._internalMasterJobBoxesStanding.mockResolvedValue({ boxes });
    expect(await hubBoxesOf("mj", "export")).toEqual([boxes[1]]);
    warehouse._internalMasterJobBoxesStanding.mockResolvedValue({ boxes: [boxes[0]] });
    expect(await hubBoxesOf("mj", "export")).toBeNull();
    warehouse._internalMasterJobBoxesStanding.mockRejectedValue(new Error("down"));
    expect(await hubBoxesOf("mj", "import")).toBeNull();
    expect(logged.warn).toHaveBeenCalled();
  });
});
