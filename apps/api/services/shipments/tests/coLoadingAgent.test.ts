import { describe, expect, it, vi } from "vitest";

// A pure rule the box reads its marks by shares a file with refusals.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import type { BoxUtilization, BoxUtilizationRow, CoLoadingSailingItem } from "../interfaces/interfaces";
import { agentBox, agentOrder, agentSailing } from "../lib/coLoadingAgent";

// What leaves the building for a handling agent: everything put in is searched for in what comes out.

const row = (more: Partial<BoxUtilizationRow>): BoxUtilizationRow => ({
  shipmentId: "s", jobNumber: "CZ1", customer: "", status: "Booked", counted: true, colli: 1, weightKg: 100, volumeCbm: 1, freightTons: 1, weightMissing: false, volumeMissing: false,
  weightSharePct: 1, volumeSharePct: 1, notStackable: false, dangerous: false, adr: [], outOfGauge: false, temperatureControlled: false, odd: null, implausible: false, ...more,
});
const meter = { used: 30, limit: 60, max: 70, pct: 50, free: 30, state: "room" as const };
const box: BoxUtilization = {
  containerType: "40' HC",
  capacity: { containerType: "40' HC", insideCbm: 76, planningCbm: 64.6, standardKg: 26000, heavyTestedKg: null, maxKg: 28000, inlandKg: null, planningPct: 85, containers: 1 },
  volume: meter, weight: meter, fullPct: 50, limitedBy: "volume",
  totals: { shipments: 3, colli: 13, weightKg: 1500.3, volumeCbm: 6.3, freightTons: 6.3 },
  missing: { weight: 0, volume: 1 }, notCounted: 2,
  rows: [
    row({ shipmentId: "mine", jobNumber: "CZ-MINE", customer: "My Consignee", colli: 3, lateReason: "SECRET REMARK", odd: "SECRET ODD" }),
    row({ shipmentId: "mine-off", jobNumber: "CZ-MINE-OFF", status: "Cancelled", counted: false }),
    row({ shipmentId: "o1", jobNumber: "CZ-OTHER-1", customer: "SECRET CUSTOMER", colli: 4, weightKg: 700.1, volumeCbm: 2.1, freightTons: 2.1, adr: ["UN 9999 SECRET"], dangerous: true, warehouse: null }),
    row({ shipmentId: "o2", jobNumber: "CZ-OTHER-2", customer: "SECRET CUSTOMER 2", colli: 6, weightKg: 700.2, volumeCbm: 3.2, freightTons: 3.2, volumeMissing: true }),
    row({ shipmentId: "o3", jobNumber: "CZ-OTHER-3", status: "Cancelled", counted: false, colli: 99 }),
  ],
};
const facts = { shipper: "Shanghai Tools", consignee: "Praha Trade", houseBolNumber: "HBL1" };
const own = new Map([["mine", facts], ["mine-off", facts]]);
const item: CoLoadingSailingItem = {
  id: "sail", serviceId: "svc", vessel: "WEEK 2", voyage: "", pol: "Shanghai (CNSHA)", pod: "Hamburg (DEHAM)", hub: "Praha (CZPRG)", containerType: "40' HC", containerCount: 1, cutoffDate: "2027-01-05", departureDate: null,
  stage: "open", createdByName: "SECRET COLLEAGUE", createdAt: "2026-12-29T00:00:00Z", costedContainers: [1], notTold: 7,
};

describe("the agent's box", () => {
  const answer = agentBox(box, own);

  it("has its own shipments in full, a cancelled one marked", () => {
    expect(answer.own.map((s) => [s.jobNumber, s.cancelled])).toEqual([["CZ-MINE", false], ["CZ-MINE-OFF", true]]);
    expect(answer.own[0]).toMatchObject({ ...facts, customer: "My Consignee", colli: 3, weightKg: 100, volumeCbm: 1, loadState: "booked" });
  });

  it("has all other counted cargo as one sum, that with its own makes the total", () => {
    expect(answer.others).toEqual({ shipments: 2, colli: 10, weightKg: 1400.3, volumeCbm: 5.3, freightTons: 5.3 });
    expect(answer.totals).toEqual(box.totals);
  });

  it("names nobody else's cargo and none of our remarks, whatever is added to a row or a box later", () => {
    const later = { ...box, profit: "SECRET PROFIT", capacity: { ...box.capacity!, cost: "SECRET COST" }, volume: { ...meter, breakEven: "SECRET" }, rows: box.rows.map((r) => ({ ...r, selling: "SECRET SELLING" })) } as BoxUtilization;
    const text = JSON.stringify(agentBox(later, own));
    expect(text).not.toMatch(/SECRET|OTHER/);
    expect(text).not.toMatch(/shipmentId/);
  });

  it("has everything in the sum for an agent with nothing in the box", () => {
    expect(agentBox(box, new Map())).toMatchObject({ own: [], others: { shipments: 3, colli: 13 } });
  });
});

describe("the agent's sailing", () => {
  it("has its dates, its fill and the room left, and nobody of ours", () => {
    const s = agentSailing({ ...item, atd: { written: 1, notes: ["SECRET"] } }, { name: "Import from Shanghai", direction: "import" }, box, own);
    expect(s).toMatchObject({ id: "sail", serviceLabel: "Import from Shanghai", cutoffDate: "2027-01-05", etaPort: null, masterJobArrival: null, free: { cbm: 30, kg: 30 }, ownShipments: 1, fill: { fullPct: 50, shipments: 3 } });
    expect(JSON.stringify(s)).not.toMatch(/SECRET|createdBy|costed|notTold|serviceId/);
  });

  it("stands by its cut-off, else its departure, the undated last", () => {
    const at = (vessel: string, cutoffDate: string | null, departureDate: string | null) => agentSailing({ ...item, vessel, cutoffDate, departureDate }, { name: "", direction: "import" }, box, own);
    expect([at("C", null, null), at("B", null, "2027-01-09"), at("A", "2027-01-05", "2027-01-20")].sort(agentOrder).map((s) => s.vessel)).toEqual(["A", "B", "C"]);
  });
});
