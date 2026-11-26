import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
const states = vi.hoisted(() => vi.fn());
vi.mock("~encore/clients", () => ({ warehouseConcept: { _internalWarehouseStates: states } }));
vi.mock("../../../lib/outbox/serviceIdentity", () => ({ serviceActor: async (companyID: string) => ({ userID: "u-system", companyID, role: "user" }) }));

import { pickupReadyOf } from "../services/pickupReadyOf";
import { publicStatusOf } from "../lib/customerLink";

// "Ready for pick-up" on the customer's link (Owl Council 2, S9): only from a warehouse working live.

const line = (state: string) => ({ shipmentId: "s1", state });

describe("ready for pick-up on the customer's page", () => {
  beforeEach(() => {
    states.mockReset();
  });

  it("is the warehouse's state, asked as the company's service identity", async () => {
    states.mockResolvedValue({ states: [line("ready")], switched: true, tolerancePct: 5 });
    expect(await pickupReadyOf("s1", "co")).toBe(true);
    expect(states).toHaveBeenCalledWith({ shipmentIds: ["s1"] }, { authData: { userID: "u-system", companyID: "co", role: "user" } });
  });

  it("is not said for cargo that waits, for a warehouse not switched yet, or when the warehouse does not answer", async () => {
    states.mockResolvedValue({ states: [line("received")], switched: true, tolerancePct: 5 });
    expect(await pickupReadyOf("s1", "co")).toBe(false);
    states.mockResolvedValue({ states: [line("ready")], switched: false, tolerancePct: 5 });
    expect(await pickupReadyOf("s1", "co")).toBe(false);
    states.mockRejectedValue(new Error("down"));
    expect(await pickupReadyOf("s1", "co")).toBe(false);
  });

  it("is a yes on the page, never the reasons the cargo waits", () => {
    const shipment = { jobNumber: "CZLCL1", customerReference: "", tradeDirection: "Import", freightMode: "Sea Freight", pol: "", pod: "", vessel: "", voyage: "", origin: "", destination: "", pcs: "", typeOfPackages: "", totalGrossWeightKg: "", totalWeightTons: null };
    const our = { name: "", phone: "", email: "" };
    expect(publicStatusOf(shipment, [], [], our, new Date(), true).pickupReady).toBe(true);
    expect(publicStatusOf(shipment, [], [], our, new Date()).pickupReady).toBe(false);
  });
});
