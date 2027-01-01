import { describe, expect, it, vi } from "vitest";

// A pure rule the box reads its marks by shares a file with refusals.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import type { AgentBooking, BoxUtilization, BoxWaitingBooking, BoxUtilizationRow, CoLoadingSailingItem } from "../interfaces/interfaces";
import { agentAnswered, agentBox, agentHomeBooking, agentOrder, agentSailing } from "../lib/coLoadingAgent";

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
  missing: { weight: 0, volume: 1 }, notCounted: 2, shortShipped: 0,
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
  id: "sail", serviceId: "svc", vessel: "WEEK 2", voyage: "", pol: "Shanghai (CNSHA)", pod: "Hamburg (DEHAM)", hub: "Praha (CZPRG)", containerType: "40' HC", containerCount: 1, cutoffDate: "2027-01-05", cutoffTime: "", docsCutoffDate: null, docsCutoffTime: "", departureDate: null,
  stage: "open", createdByName: "SECRET COLLEAGUE", createdAt: "2026-12-29T00:00:00Z", costedContainers: [1], notTold: 7,
};

describe("the agent's box", () => {
  const answer = agentBox(box, own);

  it("has its own shipments in full, a cancelled one marked", () => {
    expect(answer.own.map((s) => [s.jobNumber, s.cancelled])).toEqual([["CZ-MINE", false], ["CZ-MINE-OFF", true]]);
    expect(answer.own[0]).toMatchObject({ ...facts, customer: "My Consignee", colli: 3, weightKg: 100, volumeCbm: 1, loadState: "booked" });
  });

  it("has all other counted cargo line by line, figures only, that with its own makes the total", () => {
    expect(answer.others).toEqual([
      { colli: 6, weightKg: 700.2, volumeCbm: 3.2, freightTons: 3.2, waiting: false },
      { colli: 4, weightKg: 700.1, volumeCbm: 2.1, freightTons: 2.1, waiting: false },
    ]);
    expect(answer.totals).toEqual(box.totals);
  });

  it("names nobody else's cargo and none of our remarks, whatever is added to a row or a box later", () => {
    const later = { ...box, profit: "SECRET PROFIT", capacity: { ...box.capacity!, cost: "SECRET COST" }, volume: { ...meter, breakEven: "SECRET" }, rows: box.rows.map((r) => ({ ...r, selling: "SECRET SELLING" })) } as BoxUtilization;
    const text = JSON.stringify(agentBox(later, own));
    expect(text).not.toMatch(/SECRET|OTHER/);
    expect(text).not.toMatch(/shipmentId/);
  });

  it("has every counted shipment among the others for an agent with nothing in the box", () => {
    const all = agentBox(box, new Map());
    expect(all.own).toEqual([]);
    expect(all.others.reduce((n, o) => n + o.colli, 0)).toBe(13);
  });

  it("counts waiting bookings in the totals: its own in full, another agent's as figures", () => {
    const booked = (id: string): BoxWaitingBooking => ({ id, kind: "routed", jobNumber: "", shipper: "SECRET SHIPPER", consignee: "SECRET", reference: "SECRET", colli: 2, weightKg: 100.1, volumeCbm: 0.5, freightTons: 0.5, dangerous: true, adr: "UN 9999 SECRET", dangerousStated: true, bookedByName: "SECRET" });
    const own1 = { id: "b1", shipper: "Mine", colli: 2 } as AgentBooking;
    const answer2 = agentBox({ ...box, waiting: [booked("b1"), booked("b2")] }, own, [own1]);
    expect(answer2.bookings).toEqual([own1]);
    expect(answer2.others.filter((o) => o.waiting)).toEqual([{ colli: 2, weightKg: 100.1, volumeCbm: 0.5, freightTons: 0.5, waiting: true }]);
    expect(answer2.totals).toEqual({ shipments: 5, colli: 17, weightKg: 1700.5, volumeCbm: 7.3, freightTons: 7.3 });
    expect(JSON.stringify(answer2)).not.toMatch(/SECRET/);
  });
});

describe("the agent's sailing", () => {
  it("has its dates, its fill and the room left, and nobody of ours", () => {
    const s = agentSailing({ ...item, atd: { written: 1, notes: ["SECRET"] } }, { name: "Import from Shanghai", direction: "import" }, box, own);
    expect(s).toMatchObject({ id: "sail", serviceLabel: "Import from Shanghai", cutoffDate: "2027-01-05", etaPort: null, masterJobArrival: null, free: { cbm: 30, kg: 30 }, ownShipments: 1, fill: { fullPct: 50, shipments: 3 } });
    expect(JSON.stringify(s)).not.toMatch(/SECRET|createdBy|costed|notTold/);
  });

  it("stands by its cut-off, else its departure, the undated last", () => {
    const at = (vessel: string, cutoffDate: string | null, departureDate: string | null, stage: CoLoadingSailingItem["stage"] = "open") => agentSailing({ ...item, vessel, cutoffDate, departureDate, stage }, { name: "", direction: "import" }, box, own);
    expect([at("C", null, null), at("B", null, "2027-01-09"), at("A", "2027-01-05", "2027-01-20")].sort(agentOrder("2027-01-01")).map((s) => s.vessel)).toEqual(["A", "B", "C"]);
    // One whose departure day has passed takes nothing: after all the others.
    expect([at("Late", "2026-12-01", "2026-12-10"), at("C", null, null), at("Today", null, "2027-01-01")].sort(agentOrder("2027-01-01")).map((s) => s.vessel)).toEqual(["Today", "C", "Late"]);
    // What takes cargo stands before what is closed for it, however soon that closes.
    expect([at("Closed", "2027-01-02", null, "closed"), at("Late", null, "2026-12-10", "closed"), at("Open", "2027-02-01", null)].sort(agentOrder("2027-01-01")).map((s) => s.vessel)).toEqual(["Open", "Closed", "Late"]);
  });
});

describe("our answer to the agent's booking", () => {
  const at = new Date("2026-12-29T10:00:00Z");
  const b = { id: "b", companyId: "SECRET", createdById: "SECRET", decidedById: "SECRET", decidedByName: "SECRET COLLEAGUE", shipmentId: "SECRET ID", kind: "routed", status: "accepted", sailingId: "sail", jobNumber: "CZLCL1", shipmentCancelled: false, onSailingId: "sail" as string | null, shipper: "Tools", consignee: "Trade", reference: "R1", cargoDescription: "", colli: 4, weightKg: "1200.5", volumeCbm: "5.125", charges: [], decisionReason: "SECRET REMARK", decidedAt: at, updatedAt: at };

  it("stands in the list across sailings with its sailing, and none of our remarks, names or money", () => {
    const on = { ...b, serviceId: "svc", vessel: "MSC Anna", voyage: "041E", createdByName: "SECRET", createdAt: new Date("2026-12-20T10:00:00Z"), charges: [{ type: "revenue" as const, what: "SECRET", amount: 5, currency: "EUR" }] };
    const home = agentHomeBooking(on);
    expect(home).toMatchObject({ serviceId: "svc", sailingId: "sail", sailing: "MSC Anna 041E", status: "accepted", jobNumber: "CZLCL1", reason: "", shipmentIs: "in_box", weightKg: 1200.5, at: at.toISOString() });
    expect(JSON.stringify(home)).not.toMatch(/SECRET/);
    expect(agentHomeBooking({ ...on, status: "refused", decisionReason: "Full" })).toMatchObject({ status: "refused", reason: "Full", shipmentIs: "" });
    const waits = agentHomeBooking({ ...on, status: "waiting", decidedAt: null });
    expect(waits).toMatchObject({ status: "waiting", reason: "", shipmentIs: "", at: "2026-12-20T10:00:00.000Z" });
    expect(JSON.stringify(waits)).not.toMatch(/SECRET/);
  });

  it("gives the job number, and none of our remarks or names", () => {
    const answer = agentAnswered(b);
    expect(answer).toMatchObject({ status: "accepted", jobNumber: "CZLCL1", reason: "", shipmentIs: "in_box", weightKg: 1200.5, decidedAt: at.toISOString() });
    expect(JSON.stringify(answer)).not.toMatch(/SECRET/);
  });
  it("says the reason of a refusal", () => {
    expect(agentAnswered({ ...b, status: "refused", jobNumber: "", decisionReason: "The box is full" })).toMatchObject({ status: "refused", reason: "The box is full", shipmentIs: "" });
  });
  it("says when the accepted shipment left the sailing or was cancelled since, not where it went", () => {
    const moved = agentAnswered({ ...b, onSailingId: "SECRET SAILING" });
    expect(moved.shipmentIs).toBe("off_sailing");
    expect(JSON.stringify(moved)).not.toMatch(/SECRET/);
    expect(agentAnswered({ ...b, onSailingId: null }).shipmentIs).toBe("off_sailing");
    expect(agentAnswered({ ...b, shipmentCancelled: true }).shipmentIs).toBe("cancelled");
  });
});
