import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
const states = vi.hoisted(() => vi.fn());
vi.mock("~encore/clients", () => ({ warehouseConcept: { _internalWarehouseStates: states } }));
vi.mock("../../../lib/outbox/serviceIdentity", () => ({ serviceActor: async (companyID: string) => ({ userID: "u-system", companyID, role: "user" }) }));

import { customerWarehouseWord, pickupReadyOf } from "../services/pickupReadyOf";
import { publicStatusOf } from "../lib/customerLink";

// "Ready for pick-up" on the customer's link (Owl Council 2, S9): only from a warehouse working live - and
// (Test Council S5-01, S5-02) only when the release's prepayment stop is clear and the customer collects.

const line = (state: string, more: { collection?: string; payment?: string } = { collection: "customer", payment: "clear" }) => ({ shipmentId: "s1", state, ...more });
const READY = { pickupReady: true, inWarehouse: false };
const IN = { pickupReady: false, inWarehouse: true };
const NOTHING = { pickupReady: false, inWarehouse: false };

describe("ready for pick-up on the customer's page", () => {
  beforeEach(() => {
    states.mockReset();
  });

  it("is the warehouse's state, asked with the payment, as the company's service identity", async () => {
    states.mockResolvedValue({ states: [line("ready")], switched: true, tolerancePct: 5 });
    expect(await pickupReadyOf("s1", "co")).toEqual(READY);
    expect(states).toHaveBeenCalledWith({ shipmentIds: ["s1"], checkPayment: true }, { authData: { userID: "u-system", companyID: "co", role: "user" } });
  });

  it("is not said for cargo that waits, for a warehouse not switched yet, or when the warehouse does not answer", async () => {
    states.mockResolvedValue({ states: [line("received")], switched: true, tolerancePct: 5 });
    expect(await pickupReadyOf("s1", "co")).toEqual(IN);
    states.mockResolvedValue({ states: [line("ready")], switched: false, tolerancePct: 5 });
    expect(await pickupReadyOf("s1", "co")).toEqual(NOTHING);
    states.mockRejectedValue(new Error("down"));
    expect(await pickupReadyOf("s1", "co")).toEqual(NOTHING);
  });

  it("is not said for a prepayment job the gate would refuse, or one nobody could check (Test Council S5-01)", () => {
    // The warehouse answers "received, waiting for payment" for a held job; an older answer without the payment is no yes either.
    expect(customerWarehouseWord({ state: "received", collection: "customer", payment: "not_asked" }, true)).toEqual(IN);
    expect(customerWarehouseWord({ state: "ready", collection: "customer", payment: "held" }, true)).toEqual(IN);
    expect(customerWarehouseWord({ state: "ready", collection: "customer", payment: "unchecked" }, true)).toEqual(IN);
    expect(customerWarehouseWord({ state: "ready", collection: "customer", payment: "not_asked" }, true)).toEqual(IN);
    expect(customerWarehouseWord({ state: "ready", collection: "customer" }, true)).toEqual(IN);
    expect(customerWarehouseWord({ state: "ready", collection: "customer", payment: "clear" }, true)).toEqual(READY);
  });

  it("is not said for cargo we deliver ourselves, or while nobody said who collects (Test Council S5-02)", () => {
    expect(customerWarehouseWord({ state: "ready", collection: "us", payment: "clear" }, true)).toEqual(IN);
    expect(customerWarehouseWord({ state: "ready", collection: "unknown", payment: "clear" }, true)).toEqual(IN);
    expect(customerWarehouseWord({ state: "ready", payment: "clear" }, true)).toEqual(IN);
  });

  it("says nothing of cargo not in yet, short, or gone", () => {
    for (const state of ["expected", "at_gate", "short", "released"]) expect(customerWarehouseWord({ state, collection: "customer", payment: "clear" }, true)).toEqual(NOTHING);
    expect(customerWarehouseWord(undefined, true)).toEqual(NOTHING);
  });

  it("is a yes on the page, never the reasons the cargo waits", () => {
    const shipment = { jobNumber: "CZLCL1", customerReference: "", tradeDirection: "Import", freightMode: "Sea Freight", pol: "", pod: "", vessel: "", voyage: "", origin: "", destination: "", pcs: "", typeOfPackages: "", totalGrossWeightKg: "", totalWeightTons: null };
    const our = { name: "", phone: "", email: "" };
    expect(publicStatusOf(shipment, [], [], our, new Date(), true).pickupReady).toBe(true);
    expect(publicStatusOf(shipment, [], [], our, new Date()).pickupReady).toBe(false);
    // "In our warehouse" is never said together with "ready".
    expect(publicStatusOf(shipment, [], [], our, new Date(), false, [], true)).toMatchObject({ pickupReady: false, inWarehouse: true });
    expect(publicStatusOf(shipment, [], [], our, new Date(), true, [], true)).toMatchObject({ pickupReady: true, inWarehouse: false });
    expect(publicStatusOf(shipment, [], [], our, new Date()).inWarehouse).toBe(false);
  });
});
