import { describe, expect, it } from "vitest";
import { isWarehouseState, WAREHOUSE_STATE_TONE, warehouseStateHint, warehouseStateWords } from "./warehouseState";

// Owl Council 2, T14: the read-only "Warehouse" column of a sailing's Linked shipments.

const state = (over = {}) => ({ shipmentId: "s1", state: "received", movementId: "m1", ref: "WCZ2026000045", at: "2026-11-20T09:00:00.000Z", shortColli: 0, more: 0, ...over });

describe("the Warehouse column of Linked shipments", () => {
  it("says where the cargo stands, and a counted shortage with its colli", () => {
    expect(warehouseStateWords(state())).toBe("Received");
    expect(warehouseStateWords(state({ state: "at_gate" }))).toBe("At the gate");
    expect(warehouseStateWords(state({ state: "short", shortColli: 2 }))).toBe("Short · 2 colli");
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
