import { describe, expect, it } from "vitest";
import { gateEditedEvent, gateEditedKeys, gateOwnFields, GATE_EDITED_EVENT } from "../services/shipmentCopy";

// A gate record follows its shipment's copies, but never what the warehouse typed itself (owner, 9 Dec 2026).
describe("the copies the warehouse makes its own", () => {
  const before = { freightMode: "Sea Freight", loadType: "Consolidation", colli: 7, note: "", jobNumber: "CZLCL00000083", shipmentOwner: "a@b.cz" };

  it("are the copied fields a gate save changes", () => {
    expect(gateEditedKeys(before, { freightMode: "Rail Freight", colli: 7, note: "x" })).toEqual(["freightMode"]);
    expect(gateEditedKeys(before, { colli: 8 })).toEqual(["colli"]);
    expect(gateEditedKeys(before, { loadType: "Consolidation" })).toEqual([]);
  });

  it("never the job number, the ETA Warehouse/HUB or the shipment owner", () => {
    expect(gateEditedKeys(before, { jobNumber: "X", etaWarehouse: "2026-12-10", shipmentOwner: "c@d.cz" })).toEqual([]);
  });

  it("are read back from the record's History, each edit adding to them", () => {
    const events = [gateEditedEvent(["freightMode"], "2026-12-09T10:00:00Z", "Jana"), { kind: "other", detail: "colli" }, gateEditedEvent(["colli", "weightKg"], "2026-12-09T11:00:00Z", "Jana")];
    expect(events[0]).toMatchObject({ kind: GATE_EDITED_EVENT, label: "Edited at the gate: freight mode" });
    expect([...gateOwnFields(events)].sort()).toEqual(["colli", "freightMode", "weightKg"]);
    expect(gateOwnFields(null).size).toBe(0);
  });
});
