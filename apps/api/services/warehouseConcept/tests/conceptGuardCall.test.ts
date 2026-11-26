import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { shipments, warehouse, warehouseConcept } from "~encore/clients";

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

  it("still learns which warehouse its company works in", async () => {
    expect(await warehouse.warehouseMode(as("warehouse"))).toEqual({ mode: "live", cutoverDay: "", switched: false });
  });

  it("leaves everybody else where they were", async () => {
    expect(await warehouse.warehouseMode(as("user"))).toMatchObject({ mode: "live" });
    expect((await warehouse.warehouseList({}, as("user"))).tasks).toEqual([]);
  });
});

