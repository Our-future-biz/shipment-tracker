import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { trucking } from "~encore/clients";
import type { RateRequest } from "../../interfaces/interfaces";

// The guard of Trucking Concept's endpoints (encore.service.ts; Owl Council 3, T1 / M1), asked
// through Encore itself: the call runs the service's middleware, as a call from the web does. Runs
// only under `encore test` (TRUCKING_DB_TESTS=1 encore test services/trucking/tests/db).

const as = (role: string) => ({ authData: { userID: randomUUID(), companyID: randomUUID(), role } });

// A whole request, so Encore's own check of its shape passes and the guard is what answers.
const RATE: RateRequest = {
  fromPostcode: "11000",
  toPostcode: "60200",
  pickupDate: "2026-12-01",
  pickupTime: null,
  scope: "FTL",
  pieces: 1,
  palletPlaces: 1,
  ldm: 0,
  weightKg: 300,
  cbm: 1,
  extras: { adr: false, tailLift: false, avizace: false, timeWindow: false, b2c: false, nonStackable: false, waitingHours: 0, declaredValueCzk: null },
  customerId: null,
  serviceLevels: null,
  includeBuy: true,
  includeInternal: false,
};

describe("a call to Trucking Concept's endpoints with a login", () => {
  it("is refused for a user, a manager and an admin, whatever the endpoint asks itself", async () => {
    const refused = { code: "permission_denied", message: "Trucking Concept is a prototype and is not open to your account." };
    for (const role of ["user", "manager", "admin"]) {
      await expect(trucking.truckingSettingsGet(as(role)), role).rejects.toMatchObject(refused);
      await expect(trucking.truckingRate(RATE, as(role)), role).rejects.toMatchObject(refused);
    }
  });

  it("refuses a warehouse account by its own guard first", async () => {
    await expect(trucking.truckingSettingsGet(as("warehouse"))).rejects.toMatchObject({
      code: "permission_denied",
      message: expect.stringContaining("A warehouse account works in the warehouse only."),
    });
  });

  it("goes through for a superadmin, to the endpoint's own answer", async () => {
    const { settings } = await trucking.truckingSettingsGet(as("superadmin"));
    expect(settings).toBeDefined();
  });
});

describe("what Trucking Concept's guard leaves open", () => {
  it("the haulier's own pages: an unknown link answers as it always did, for anybody", async () => {
    await expect(trucking.publicTransportOrderGet({ token: "not-a-link" }, as("user"))).rejects.toMatchObject({ code: "not_found" });
  });

  it("the rating Sales calls for its users: the road quote and the overnight check (role user)", async () => {
    const outcome = await trucking._internalTruckingRate(RATE, as("user")).then(
      () => "answered",
      (err: { code?: string }) => err.code,
    );
    expect(outcome).not.toBe("permission_denied");
  });
});
