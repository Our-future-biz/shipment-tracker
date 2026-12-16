import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock("encore.dev/api", () => ({ api: (_o: unknown, h: unknown) => h, APIError: {} }));
import { recordSignals } from "./managersCockpit";
import { transitPassesCustoms, validMrn } from "./overrideCustoms";
import type { GateMovementItem } from "../interfaces/gate.interfaces";

// Pure: no database. Mock test WHC-1253: T1 cargo with a valid departure MRN typed at the gate passes
// its Customs line and waits for no arrival MRN, so the Managers cockpit says "MRN missing" as little as
// the Gate Log does.

const NOW = new Date("2026-10-23T10:00:00Z");
const TODAY = "2026-10-23";
const DEPARTURE_MRN = "26CZ59000011111117";

const item = (over: Partial<GateMovementItem> = {}): GateMovementItem =>
  ({
    id: "m1",
    gateRef: "G1",
    positionRef: "WCZ2026000001",
    jobNumber: "CZ00000001",
    customer: "ACME",
    warehouseTaskId: "t1",
    visit: "výdej",
    handling: "Import",
    operationType: "LCL consolidation",
    customsMode: "T1",
    customsStatus: "Under Customs Clearance",
    mrn: "",
    departureMrn: "",
    departureMrnBy: "",
    status: "In Warehouse",
    gateIn: null,
    gateOut: null,
    impRelease: null,
    leftAt: null,
    eta: "",
    slot: "",
    freeDays: null,
    overridden: false,
    armed: true,
    needsAttention: false,
    pinLocked: false,
    releaseGates: [],
    openExceptions: 0,
    exceptions: [],
    events: [],
    dockSlots: [],
    transportLegs: [],
    subPositions: [],
    shipmentId: null,
    shipmentCheckedAt: null,
    shipmentUpdate: null,
    storage: { started: false, stopped: false, state: "Not started", freeDays: 7, freeDaysLeft: 7, daysInWarehouse: 0, chargeableDays: 0, estimatedCzk: 0, dailyCzk: 0, startDate: "", stopDate: "", lastFreeDay: "", wm: 1, startSource: "" },
    lifecycle: { stage: "in_warehouse", label: "In warehouse", at: null, refused: false, steps: [] },
    ...over,
  }) as unknown as GateMovementItem;

const mrnMissing = (m: GateMovementItem) => recordSignals(m, TODAY, NOW).some((s) => s.text.startsWith("MRN missing"));

describe("the cockpit's MRN missing on T1 cargo", () => {
  it("is not raised when the cargo leaves under a valid departure MRN typed at the gate", () => {
    expect(validMrn(DEPARTURE_MRN)).toBe(true);
    const m = item({ departureMrn: DEPARTURE_MRN, departureMrnBy: "Eva" });
    expect(transitPassesCustoms(m)).toBe(true);
    expect(mrnMissing(m)).toBe(false);
  });

  it("is still raised without the departure MRN, or when it was only copied from the shipment", () => {
    expect(mrnMissing(item())).toBe(true);
    expect(mrnMissing(item({ departureMrn: DEPARTURE_MRN, departureMrnBy: "Shipments" }))).toBe(true);
    // Not transit: a departure MRN passes nothing.
    expect(mrnMissing(item({ customsMode: "", departureMrn: DEPARTURE_MRN, departureMrnBy: "Eva" }))).toBe(true);
  });
});
