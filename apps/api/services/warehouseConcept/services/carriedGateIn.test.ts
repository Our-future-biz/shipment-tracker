import { describe, expect, it } from "vitest";
import { carriedDayKeptEvent, gateInCarriedOver } from "./carriedGateIn";

// Mock test WHC-2479: voiding a gate-in only carried over from Shipments says the day was set in Shipments
// and a void leaves it - not that it "was set from this stamp" with a "Shipment may need correcting". Pure
// rules; the void itself is gateAdmin.service.

const gateIn = new Date("2026-12-01T23:00:00Z"); // 2 Dec 2026 in Prague
const carried = { visit: "příjem", gateIn, events: [{ kind: "created" }, { kind: "carriedOver" }] };

describe("a gate-in carried over from Shipments", () => {
  it("is one the record was carried over with and never stamped here", () => {
    expect(gateInCarriedOver("gateIn", carried)).toBe(true);
  });

  it("is not a gate-in stamped here, another stamp, an outbound record or a record never carried over", () => {
    expect(gateInCarriedOver("gateIn", { ...carried, events: [...carried.events, { kind: "gateIn" }] })).toBe(false);
    expect(gateInCarriedOver("impRelease", carried)).toBe(false);
    expect(gateInCarriedOver("gateIn", { ...carried, visit: "výdej" })).toBe(false);
    expect(gateInCarriedOver("gateIn", { ...carried, events: [{ kind: "created" }, { kind: "gateIn" }] })).toBe(false);
    expect(gateInCarriedOver("gateIn", { ...carried, gateIn: null })).toBe(false);
  });

  it("leaves the History line that the shipment's day was set in Shipments and stays", () => {
    expect(carriedDayKeptEvent("2026-12-02", "2026-12-15T09:00:00.000Z", "Eva Manager")).toEqual({
      kind: "shipmentDayKept",
      label: "Shipment's warehouse received date not taken back",
      at: "2026-12-15T09:00:00.000Z",
      by: "Eva Manager",
      detail: "the shipment's 02.12.2026 was set in Shipments, not by this stamp — a void leaves it",
    });
  });
});
