import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { trucking } from "~encore/clients";
import type { RateRequest } from "../../interfaces/interfaces";
import { truckingSwitchRepository } from "../../repositories/truckingSwitch.repository";
import { truckingSwitchService } from "../../services/truckingSwitch.service";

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
    const refused = { code: "permission_denied", message: "Trucking Concept is not open to your account." };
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

// The company switch (Owl Council 3, T6 · D5), asked through Encore as the web asks it.
describe("a company switched on to Trucking", () => {
  const event = (mode: string) => ({ at: new Date().toISOString(), by: "Test", mode, cutoverDay: "", people: [], note: "" });

  it("lets its named pilot people in from the cut-over day, and nobody else of it", async () => {
    const companyId = randomUUID();
    const pilot = randomUUID();
    await truckingSwitchRepository.set(companyId, { mode: "on", cutoverDay: "2020-01-01", pilotUserIds: [pilot] }, "Test", event("on"));
    const of = (userID: string, role = "user") => ({ authData: { userID, companyID: companyId, role } });
    expect((await trucking.truckingSettingsGet(of(pilot))).settings).toBeDefined();
    await expect(trucking.truckingSettingsGet(of(randomUUID(), "manager"))).rejects.toMatchObject({ code: "permission_denied" });
    // Who may use Trucking is answered to everybody signed in.
    expect(await trucking.truckingAccess(of(randomUUID(), "manager"))).toMatchObject({ allowed: false, open: true, mode: "on" });
    expect(await trucking.truckingAccess(of(pilot))).toMatchObject({ allowed: true, open: true });
  });

  it("before its cut-over day nobody of it gets in, and Off closes it again; its history keeps each change", async () => {
    const companyId = randomUUID();
    const pilot = randomUUID();
    await truckingSwitchRepository.set(companyId, { mode: "on", cutoverDay: "2099-01-01", pilotUserIds: [] }, "Test", event("on"));
    const of = (userID: string) => ({ authData: { userID, companyID: companyId, role: "user" } });
    await expect(trucking.truckingSettingsGet(of(pilot))).rejects.toMatchObject({ code: "permission_denied" });
    const row = await truckingSwitchRepository.set(companyId, { mode: "off", cutoverDay: "", pilotUserIds: [] }, "Test", event("off"));
    expect(row.events.map((e) => e.mode)).toEqual(["on", "off"]);
    // Saving through the service forgets the copy it keeps for 30 seconds; written here around it, so forget it here.
    truckingSwitchService.forget();
    expect(await trucking.truckingAccess(of(pilot))).toMatchObject({ allowed: false, open: false, mode: "off" });
  });
});
