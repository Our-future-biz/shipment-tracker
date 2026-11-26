import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { warehouseConcept } from "~encore/clients";

// The guard of Warehouse Concept's exposed endpoints (encore.service.ts; Owl Council 2, C2 / T1),
// asked through Encore itself: the call runs the service's middleware, as a call from the web does.
// A company of its own, so the Gate Log read is empty whatever else the test database holds.

const as = (role: string) => ({ authData: { userID: randomUUID(), companyID: randomUUID(), role } });

describe("a call to Warehouse Concept's exposed endpoints", () => {
  it("is refused for a user, a manager and an admin: the prototype is not open to them", async () => {
    for (const role of ["user", "manager", "admin"]) {
      await expect(warehouseConcept.gateMovementList({}, as(role)), role).rejects.toMatchObject({
        code: "permission_denied",
        message: expect.stringContaining("Warehouse Concept is a prototype and is not open to your account."),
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
