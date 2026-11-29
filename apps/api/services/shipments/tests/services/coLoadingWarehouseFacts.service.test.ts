import { beforeEach, describe, expect, it, vi } from "vitest";

// What Co-Loading reads of our own warehouse (Owl Council 2, T14; Test Council S5-Q4 (b)), against a stand-in for
// Warehouse Concept: shown only for a company working in it or a caller who sees the concept modules, and an empty,
// unshown answer - logged - when the warehouse does not answer: a page never fails for it.
const warehouseConcept = vi.hoisted(() => ({ _internalWarehouseStates: vi.fn(), _internalWarehouseBoxes: vi.fn() }));
const logged = vi.hoisted(() => ({ warn: vi.fn() }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: logged }));
vi.mock("~encore/auth", () => ({ getAuthData: vi.fn() }));
vi.mock("~encore/clients", () => ({ warehouseConcept }));

import { warehouseShown, warehouseStatesOf, warehouseVgmOf } from "../../services/coLoadingWarehouseFacts";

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
const box = { masterJobId: "mj-1", number: "MSCU6119027", vgmSent: { kg: 4442, by: "Eva", at: "2026-11-26T13:05:00.000Z" }, sentDiffers: true, gateOutAt: null };

beforeEach(() => {
  vi.clearAllMocks();
  warehouseConcept._internalWarehouseStates.mockResolvedValue({ states: [state(A)], switched: true, tolerancePct: 7 });
  warehouseConcept._internalWarehouseBoxes.mockResolvedValue({ boxes: [box], switched: true });
});

describe("whether the warehouse is shown", () => {
  it("is shown for a company working in Warehouse Concept, and to a superadmin whatever the company", () => {
    expect(warehouseShown(true, "user")).toBe(true);
    expect(warehouseShown(false, "superadmin")).toBe(true);
    for (const role of ["user", "manager", "admin", ""]) expect(warehouseShown(false, role)).toBe(false);
  });
});

describe("the Warehouse column", () => {
  it("gives each shipment's state with the tolerance for a company working in Warehouse Concept", async () => {
    expect(await warehouseStatesOf([A, B, A], "user")).toEqual({ shown: true, states: [state(A)], tolerancePct: 7 });
    expect(warehouseConcept._internalWarehouseStates).toHaveBeenCalledWith({ shipmentIds: [A, B] });
  });

  it("shows nothing of a company not switched: its records there are a prototype's", async () => {
    warehouseConcept._internalWarehouseStates.mockResolvedValue({ states: [state(A)], switched: false, tolerancePct: 7 });
    expect(await warehouseStatesOf([A], "manager")).toEqual({ shown: false, states: [], tolerancePct: 7 });
    expect((await warehouseStatesOf([A], "superadmin")).states).toEqual([state(A)]);
  });

  it("is left out, logged, when the warehouse does not answer, and asks nothing for no shipments", async () => {
    warehouseConcept._internalWarehouseStates.mockRejectedValue(new Error("unavailable"));
    expect(await warehouseStatesOf([A], "user")).toEqual({ shown: false, states: [], tolerancePct: 5 });
    expect(logged.warn).toHaveBeenCalledTimes(1);
    warehouseConcept._internalWarehouseStates.mockClear();
    expect(await warehouseStatesOf([], "user")).toEqual({ shown: false, states: [], tolerancePct: 5 });
    expect(warehouseConcept._internalWarehouseStates).not.toHaveBeenCalled();
  });
});

describe("the VGM of a Master Job's boxes", () => {
  it("gives each box with the VGM as sent, and whether it is to be sent again", async () => {
    expect(await warehouseVgmOf("mj-1", "user")).toEqual({ shown: true, boxes: [{ number: "MSCU6119027", vgmSent: box.vgmSent, sentDiffers: true, gateOutAt: null }] });
    expect(warehouseConcept._internalWarehouseBoxes).toHaveBeenCalledWith({ masterJobIds: ["mj-1"] });
  });

  it("shows nothing of a company not switched, and nothing - logged - when the warehouse does not answer", async () => {
    warehouseConcept._internalWarehouseBoxes.mockResolvedValue({ boxes: [box], switched: false });
    expect(await warehouseVgmOf("mj-1", "user")).toEqual({ shown: false, boxes: [] });
    warehouseConcept._internalWarehouseBoxes.mockRejectedValue(new Error("unavailable"));
    expect(await warehouseVgmOf("mj-1", "superadmin")).toEqual({ shown: false, boxes: [] });
    expect(logged.warn).toHaveBeenCalledTimes(1);
  });
});
