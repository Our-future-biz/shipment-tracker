import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { auth, shipments, warehouse, warehouseConcept } from "~encore/clients";

// The guard of Warehouse Concept's exposed endpoints (encore.service.ts; Owl Council 2, C2 / T1),
// asked through Encore itself: the call runs the service's middleware, as a call from the web does.
// A company of its own, so the Gate Log read is empty whatever else the test database holds.

const as = (role: string) => ({ authData: { userID: randomUUID(), companyID: randomUUID(), role } });

describe("a call to Warehouse Concept's exposed endpoints", () => {
  it("is refused for a user, a manager and an admin of a company that is not switched to it", async () => {
    for (const role of ["user", "manager", "admin"]) {
      await expect(warehouseConcept.gateMovementList({}, as(role)), role).rejects.toMatchObject({
        code: "permission_denied",
        message: expect.stringContaining("Warehouse Concept is not open to your account."),
      });
      // An endpoint that names managers itself is behind the same guard.
      await expect(warehouseConcept.warehouseManagersCockpit(as(role)), role).rejects.toMatchObject({ code: "permission_denied" });
    }
  });

  it("goes through for a superadmin, to the endpoint's own answer", async () => {
    expect(await warehouseConcept.gateMovementList({}, as("superadmin"))).toEqual({ movements: [] });
  });

  it("leaves the endpoints other services call open to their users: a manager's Shipments → Managers reads through one", async () => {
    const answer = await warehouseConcept._internalWarehouseOperationsFacts({ shipmentIds: [] }, as("manager"));
    expect(answer).toBeDefined();
  });
});

// Owl Council 2, M5: a warehouse hand's account works in the warehouse only. Asked through Encore,
// so each service's own guard (lib/warehouseRole) runs as it does for a call from the web.
describe("a warehouse account outside Warehouse Concept", () => {
  it("is refused by the other services, whatever it asks", async () => {
    const hand = as("warehouse");
    const refused = { code: "permission_denied", message: expect.stringContaining("A warehouse account works in the warehouse only.") };
    await expect(shipments.shipmentList({}, hand)).rejects.toMatchObject(refused);
    await expect(warehouse.warehouseList({}, hand)).rejects.toMatchObject(refused);
  });

  // Test Council S4-02 (Blocker B3): the session is read again on every page load. The guard refused it, and the
  // phone sat on "The server could not be reached" until its token ran out. Past the guard the endpoint checks the
  // token itself - a made-up one is "unauthenticated", which the web answers with the login page, never a lock-out.
  it("reaches its own session read: the guard lets GET /auth/me through to the endpoint's own token check", async () => {
    await expect(auth.authMe({ authorization: "Bearer not-a-token" }, as("warehouse"))).rejects.toMatchObject({ code: "unauthenticated" });
    // Exactly as for everybody else.
    await expect(auth.authMe({ authorization: "Bearer not-a-token" }, as("user"))).rejects.toMatchObject({ code: "unauthenticated" });
    // Nothing else of the accounts opens with it.
    await expect(auth.userCreate({ email: "x@example.com", displayName: "X", role: "user", password: "not-used-12345" } as never, as("warehouse"))).rejects.toMatchObject({
      code: "permission_denied",
      message: expect.stringContaining("A warehouse account works in the warehouse only."),
    });
  });

  // Test Council B2 (= S3-01 = S4-01 = X-01): the gate's outbox sends a stamp's day to PATCH /shipments/:id as the
  // hand who stamped, marked as the app's own write. The guard refused it as the hand's own edit, so the day never
  // reached the shipment. Asked here exactly as lib/outbox/shipmentUpdateAs calls it.
  it("has the day its gate stamp owes the shipment let through as the app's own write, to the endpoint's own answer", async () => {
    const hand = as("warehouse");
    const shipmentId = randomUUID();
    // No such shipment in this company: the endpoint itself answers, so the guard let the call in.
    await expect(
      shipments.shipmentUpdate({ shipmentId, warehouseReceivedDate: "2026-11-27" }, { authData: { ...hand.authData, appWrite: true } }),
    ).rejects.toMatchObject({ code: "not_found", message: expect.stringContaining("Shipment not found") });
  });

  it("is still refused its own edit of a shipment, and any other call even with the app's mark", async () => {
    const hand = as("warehouse");
    const refused = { code: "permission_denied", message: expect.stringContaining("A warehouse account works in the warehouse only.") };
    const shipmentId = randomUUID();
    // The same update without the mark is the hand's own edit (no browser request can carry the mark).
    await expect(shipments.shipmentUpdate({ shipmentId, warehouseReceivedDate: "2026-11-27" }, hand)).rejects.toMatchObject(refused);
    await expect(shipments.shipmentUpdate({ shipmentId, customer: "Somebody else" }, hand)).rejects.toMatchObject(refused);
    // The mark opens the one update only.
    const marked = { authData: { ...hand.authData, appWrite: true } };
    await expect(shipments.shipmentList({}, marked)).rejects.toMatchObject(refused);
    await expect(shipments.shipmentGet({ shipmentId }, marked)).rejects.toMatchObject(refused);
    await expect(warehouse.warehouseList({}, marked)).rejects.toMatchObject(refused);
  });

  it("still learns which warehouse its company works in", async () => {
    expect(await warehouse.warehouseMode(as("warehouse"))).toEqual({ mode: "live", cutoverDay: "", switched: false });
  });

  it("leaves everybody else where they were", async () => {
    expect(await warehouse.warehouseMode(as("user"))).toMatchObject({ mode: "live" });
    expect((await warehouse.warehouseList({}, as("user"))).tasks).toEqual([]);
  });
});


// Trucking's LTL trips announced to our warehouse (Owl Council 3, R1 · M3 · T2; decision D6): only to a
// company whose warehouse works in Warehouse Concept. Asked through Encore, as Trucking's outbox calls.
describe("a Trucking trip announced to a company's warehouse", () => {
  const trip = { shipmentId: randomUUID(), tripRef: "LCZ26-0001", tripKind: "PICKUP_RUN", haulierName: "Rapid", plate: "1AB 2345", driver: "", driverPhone: "", expectedAt: "2026-10-15T08:00:00.000Z" };

  it("is refused while the company's warehouse is the live one, and its withdrawal still goes through", async () => {
    const who = as("user");
    const refused = { code: "failed_precondition", message: "This company's warehouse does not work in Warehouse Concept — a Trucking trip is not announced here" };
    await expect(warehouseConcept._internalWarehouseExpectArrival({ ...trip, pieces: 1, weightKg: 100, cbm: 1 }, who)).rejects.toMatchObject(refused);
    await expect(warehouseConcept._internalWarehouseExpectDeparture({ ...trip, tripKind: "LINEHAUL" }, who)).rejects.toMatchObject(refused);
    expect(await warehouseConcept._internalWarehouseCancelExpected({ shipmentId: trip.shipmentId, tripRef: trip.tripRef }, who)).toEqual({ ok: true });
  });
});
