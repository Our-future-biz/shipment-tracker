import { describe, expect, it } from "vitest";
import { isWarehouseState, measuredLines, storageWords, WAREHOUSE_STATE_TONE, warehouseStateHint, warehouseStateWords } from "./warehouseState";

// Owl Council 2, T14: the read-only "Warehouse" column of a sailing's Linked shipments.

const state = (over = {}) => ({ shipmentId: "s1", state: "received", movementId: "m1", ref: "WCZ2026000045", at: "2026-11-20T09:00:00.000Z", shortColli: 0, more: 0, ...over });

describe("the Warehouse column of Linked shipments", () => {
  it("says where the cargo stands, and a counted shortage with its colli", () => {
    expect(warehouseStateWords(state())).toBe("Received");
    expect(warehouseStateWords(state({ state: "at_gate" }))).toBe("At the gate");
    expect(warehouseStateWords(state({ state: "short", shortColli: 2 }))).toBe("Short · 2 colli");
    expect(warehouseStateWords(state({ partExpected: true }))).toBe("Received · a part still to come");
    expect(warehouseStateWords(state({ state: "short" }))).toBe("Short");
    // A state this screen does not know yet is shown as it came, never dropped.
    expect(warehouseStateWords(state({ state: "quarantined" }))).toBe("quarantined");
    expect(isWarehouseState("quarantined")).toBe(false);
    expect(WAREHOUSE_STATE_TONE.short).toBe("red");
  });

  it("names the warehouse position, since when, and more records of the shipment", () => {
    const when = () => "20.11.2026 10:00";
    expect(warehouseStateHint(state(), when)).toBe("Warehouse position WCZ2026000045: received since 20.11.2026 10:00. Read from the warehouse; nothing is changed from here.");
    expect(warehouseStateHint(state({ state: "expected", at: null, more: 2 }), when)).toBe(
      "Warehouse position WCZ2026000045: expected · 2 more warehouse records of this shipment. Read from the warehouse; nothing is changed from here.",
    );
  });
});

// Test Council S5-05, S5-01, S5-02: what the column says of a house in a box, and of "ready".
describe("a house in a box at the hub, and cargo ready by the lines", () => {
  const when = () => "20.11.2026 10:00";
  it("says the box a house is stuffed or planned in - it showed only Received, so a roll left it there unseen", () => {
    expect(warehouseStateWords(state({ box: { number: "MSCU6119027", stuffed: true } }))).toBe("Stuffed in MSCU6119027");
    expect(warehouseStateWords(state({ box: { number: "MSCU6119027", stuffed: false } }))).toBe("Planned in MSCU6119027");
    expect(warehouseStateHint(state({ box: { number: "MSCU6119027", stuffed: true } }), when)).toContain("stuffed in container MSCU6119027 - it leaves in that box: take it out there before it is rolled or taken off the sailing");
    // The words keep the container number's capitals (only the first letter is lowered).
    expect(warehouseStateHint(state({ box: { number: "MSCU6119027", stuffed: true } }), when)).toMatch(/^Warehouse position WCZ2026000045: stuffed in MSCU6119027 since /);
    // Once it left with the box it is simply released.
    expect(warehouseStateWords(state({ state: "released", box: null }))).toBe("Released");
  });

  it("does not call cargo ready for pick-up where the payment was not asked, and says who collects", () => {
    expect(warehouseStateWords(state({ state: "ready", payment: "not_asked" }))).toBe("Received · payment not checked");
    expect(warehouseStateWords(state({ state: "ready", payment: "clear" }))).toBe("Ready for pick-up");
    // An answer of an older server, without the payment: as before.
    expect(warehouseStateWords(state({ state: "ready" }))).toBe("Ready for pick-up");
    const hint = warehouseStateHint(state({ state: "ready", payment: "not_asked", collection: "us" }), when);
    expect(hint).toContain("whether a prepayment job is paid is checked on the warehouse record and at the release");
    expect(hint).toContain("we deliver it");
    expect(warehouseStateHint(state({ state: "received", waitingFor: ["Payment (on prepayment and not paid)"] }), when)).toContain("waiting for Payment (on prepayment and not paid) before pick-up");
  });
});

// Owl Council 2, F4 / F7: what the warehouse measured beside what was declared, and storage past free time.
describe("the measured figures and storage in the Warehouse column", () => {
  const measured = (over = {}) => ({ weighedKg: 1062, weighedVariancePct: 0.062, weighedFlagged: true, remeasured: { colli: 10, kg: 1000, cbm: 4.8 }, ...over });
  const THAT_DAY = "More than the warehouse's tolerance on the day it was weighed off the declared figure — the co-loader bills what was measured";
  const TODAY_5 = "More than the warehouse's 5 % tolerance off the declared figure — the co-loader bills what was measured";
  it("compares a re-weigh again once the shipment's Total Weight was corrected, and else keeps the warehouse's own mark", () => {
    const only = { measured: measured({ remeasured: null }) };
    const cargo = { weightKg: 1000, volumeCbm: 4 };
    // Not corrected: the day's mark stays, whatever the tolerance is now, and its hint names no percentage.
    expect(measuredLines(only, { ...cargo, totalKg: 1000 }, 10)).toEqual([{ text: "Weighed 1,062 kg (+6.2 %)", over: true, hint: THAT_DAY }]);
    // The Total Weight corrected to what was weighed, or away from it.
    expect(measuredLines(only, { ...cargo, totalKg: 1060 }, 5)).toEqual([{ text: "Weighed 1,062 kg (+0.2 %)", over: false }]);
    expect(measuredLines({ measured: measured({ weighedFlagged: false, weighedVariancePct: 0.002, remeasured: null }) }, { ...cargo, totalKg: 1000 }, 5)).toEqual([{ text: "Weighed 1,062 kg (+6.2 %)", over: true, hint: TODAY_5 }]);
    // Declared only after the weighing; and nothing declared any more: as the warehouse had it.
    expect(measuredLines({ measured: measured({ weighedFlagged: false, weighedVariancePct: null, remeasured: null }) }, { ...cargo, totalKg: 1050 }, 5)).toEqual([{ text: "Weighed 1,062 kg (+1.1 %)", over: false }]);
    expect(measuredLines(only, { ...cargo, totalKg: 0 }, 5)).toEqual([{ text: "Weighed 1,062 kg (+6.2 %)", over: true, hint: THAT_DAY }]);
  });

  it("puts the re-weigh and the remeasured volume beside the declared, marked beyond the tolerance", () => {
    expect(measuredLines({ measured: measured() }, { weightKg: 1000, volumeCbm: 4 }, 5)).toEqual([
      { text: "Weighed 1,062 kg (+6.2 %)", over: true, hint: THAT_DAY },
      { text: "Measured 4.80 cbm (+20.0 %)", over: true, hint: TODAY_5 },
    ]);
    expect(measuredLines({ measured: measured({ weighedFlagged: false, remeasured: { colli: 10, kg: 1000, cbm: 4.1 } }) }, { weightKg: 1000, volumeCbm: 4 }, 5)).toEqual([
      { text: "Weighed 1,062 kg (+6.2 %)", over: false },
      { text: "Measured 4.10 cbm (+2.5 %)", over: false },
    ]);
    // Nothing declared to compare with: the figure alone, no mark.
    expect(measuredLines({ measured: measured({ weighedKg: null, remeasured: { colli: 1, kg: 1, cbm: 2 } }) }, { weightKg: 0, volumeCbm: 0 }, 5)).toEqual([
      { text: "Measured 1 kg", over: false },
      { text: "Measured 2.00 cbm", over: false },
    ]);
    // Only the weight differs, and no weighbridge weighed it: the weight is marked (COL-1067).
    expect(measuredLines({ measured: measured({ weighedKg: null, weighedVariancePct: null, weighedFlagged: false, remeasured: { colli: 2, kg: 1000, cbm: 5.88 } }) }, { weightKg: 860, volumeCbm: 5.88 }, 5)).toEqual([
      { text: "Measured 1,000 kg (+16.3 %)", over: true, hint: TODAY_5 },
      { text: "Measured 5.88 cbm (+0.0 %)", over: false },
    ]);
    expect(measuredLines({}, { weightKg: 1, volumeCbm: 1 }, 5)).toEqual([]);
  });

  it("says storage past free time, or nothing", () => {
    expect(storageWords({ storage: { chargeableDays: 9, estimatedCzk: 1980 } })).toBe("Storage 9 days past free time (est. 1,980 CZK)");
    expect(storageWords({ storage: { chargeableDays: 1, estimatedCzk: 120 } })).toBe("Storage 1 day past free time (est. 120 CZK)");
    expect(storageWords({ storage: null })).toBeNull();
  });
});

describe("ready for pick-up (Owl Council 2, S9)", () => {
  const when = () => "20.11.2026 10:00";
  it("is said in the column, and a received house says what its pick-up waits for", () => {
    expect(warehouseStateWords(state({ state: "ready" }))).toBe("Ready for pick-up");
    expect(warehouseStateHint(state({ waitingFor: ["B/L / release order", "Customs"] }), when)).toBe(
      "Warehouse position WCZ2026000045: received since 20.11.2026 10:00 · waiting for B/L / release order, Customs before pick-up. Read from the warehouse; nothing is changed from here.",
    );
  });
});
