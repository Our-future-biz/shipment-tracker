import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { warehouseStates, type StateExtras, type StateRecord } from "../services/warehouseState";
import { sailingsOfHouses } from "../services/container.service";
import { containerNumberCheck, normalizeContainerNumber } from "../../../lib/containerNumber";

// Owl Council 2, T14: the smallest sound seam between Co-Loading and the warehouse is read-only,
// through the shipment - where a house's cargo stands, the sailing a container's houses are on -
// and one warehouse container per box, by a number that is checked.

const sailings = vi.hoisted(() => ({ of: [] as { shipmentId: string; sailingId: string; serviceId: string; vessel: string; voyage: string }[], fail: false }));
vi.mock("~encore/clients", async () => ({
  shipments: {
    shipmentUpdate: vi.fn(async () => ({})),
    shipmentGet: vi.fn((await import("./shipmentFakes")).getShipment),
    _internalCoLoadingSailingsOf: vi.fn(async ({ shipmentIds }: { shipmentIds: string[] }) => {
      if (sailings.fail) throw new Error("down");
      return { sailings: sailings.of.filter((s) => shipmentIds.includes(s.shipmentId)) };
    }),
    _internalCoLoadingPlanningShare: vi.fn(async () => ({ planningVolumePct: 90 })),
  },
  invoicing: (await import("./shipmentFakes")).invoicingFake,
  auth: (await import("./authFake")).authFake([]),
}));

import { warehouseImportService } from "../services/warehouseImport.service";
import { warehouseRecordsService as records } from "../services/warehouseRecords.service";
import { containerService } from "../services/container.service";
import { forgetPlanningShares } from "../services/planningShare";

const at = (iso: string) => new Date(iso);
const record = (over: Partial<StateRecord & { shipmentId: string | null }> = {}): StateRecord & { shipmentId: string | null } => ({
  id: "m1",
  ref: "WCZ2026000001",
  shipmentId: "s1",
  gateIn: null,
  expReceipt: null,
  receivedAt: null,
  impRelease: null,
  leftAt: null,
  createdAt: at("2026-11-01T00:00:00Z"),
  ...over,
});

describe("where a shipment's cargo stands in the warehouse", () => {
  const stateOf = (over: Partial<StateRecord> = {}, short = new Map<string, number>()) => warehouseStates([record(over)], short)[0]!;

  it("is expected, at the gate, received, short or released - the furthest it has got", () => {
    expect(stateOf()).toMatchObject({ shipmentId: "s1", state: "expected", at: null, movementId: "m1", ref: "WCZ2026000001", more: 0 });
    expect(stateOf({ gateIn: at("2026-11-02T08:00:00Z") })).toMatchObject({ state: "at_gate", at: "2026-11-02T08:00:00.000Z" });
    expect(stateOf({ gateIn: at("2026-11-02T08:00:00Z"), expReceipt: at("2026-11-02T09:00:00Z") })).toMatchObject({ state: "received", at: "2026-11-02T09:00:00.000Z" });
    // An outbound house ticked received at the stripping tally.
    expect(stateOf({ receivedAt: at("2026-11-03T09:00:00Z") })).toMatchObject({ state: "received" });
    expect(stateOf({ receivedAt: at("2026-11-03T09:00:00Z"), impRelease: at("2026-11-05T09:00:00Z") })).toMatchObject({ state: "released", at: "2026-11-05T09:00:00.000Z" });
    // Export cargo that left in its container.
    expect(stateOf({ expReceipt: at("2026-11-02T09:00:00Z"), leftAt: at("2026-11-06T09:00:00Z") })).toMatchObject({ state: "released" });
  });

  it("says when a part of it is still to come: two deliveries, the newer one in", () => {
    const parts = (first: Partial<StateRecord>) => warehouseStates([record({ id: "old", ...first }), record({ id: "new", createdAt: at("2026-11-02T00:00:00Z"), expReceipt: at("2026-11-02T09:00:00Z") })], new Map())[0]!;
    expect(parts({})).toMatchObject({ state: "received", movementId: "new", more: 1, partExpected: true });
    expect(parts({ expReceipt: at("2026-11-01T09:00:00Z") }).partExpected).toBe(false);
    expect(stateOf().partExpected).toBe(false);
  });

  it("is short while a Short exception is open on cargo that came in part", () => {
    const short = new Map([["m1", 2]]);
    expect(stateOf({ receivedAt: at("2026-11-03T09:00:00Z") }, short)).toMatchObject({ state: "short", shortColli: 2 });
    // Nothing has come yet: still expected. Released: the shortage is history.
    expect(stateOf({}, short)).toMatchObject({ state: "expected", shortColli: 0 });
    expect(stateOf({ receivedAt: at("2026-11-03T09:00:00Z"), impRelease: at("2026-11-05T09:00:00Z") }, short)).toMatchObject({ state: "released", shortColli: 0 });
  });

  it("answers per shipment by its newest record, and leaves out records of no shipment", () => {
    const got = warehouseStates(
      [
        record({ id: "old", createdAt: at("2026-10-01T00:00:00Z"), impRelease: at("2026-10-05T00:00:00Z") }),
        record({ id: "new", createdAt: at("2026-11-10T00:00:00Z"), gateIn: at("2026-11-11T00:00:00Z") }),
        record({ id: "x", shipmentId: null }),
        record({ id: "other", shipmentId: "s2" }),
      ],
      new Map(),
    );
    expect(got.map((s) => [s.shipmentId, s.movementId, s.state, s.more])).toEqual([
      ["s1", "new", "at_gate", 1],
      ["s2", "other", "expected", 0],
    ]);
  });
});

describe("what the warehouse measured, and storage past free time (F4 / F7)", () => {
  const extras = (over: Partial<StateExtras> = {}): StateExtras => ({
    reweigh: { weighedKg: 1062, variancePct: 0.062, flagged: true },
    remeasured: { colli: 10, kg: 1000, cbm: 4.8 },
    storage: { started: true, stopped: false, chargeableDays: 9, estimatedCzk: 1980 },
    ...over,
  });
  const one = (x: StateExtras, rec = {}) => warehouseStates([record({ gateIn: at("2026-11-02T08:00:00Z"), ...rec })], new Map(), new Map([["m1", x]]))[0]!;

  it("says the latest re-weigh, whether beyond the tolerance, and the remeasured lines' totals", () => {
    expect(one(extras()).measured).toEqual({ weighedKg: 1062, weighedVariancePct: 0.062, weighedFlagged: true, remeasured: { colli: 10, kg: 1000, cbm: 4.8 } });
    expect(one(extras({ reweigh: null, remeasured: null })).measured).toEqual({ weighedKg: null, weighedVariancePct: null, weighedFlagged: false, remeasured: null });
  });

  it("says storage past free time while the cargo is here; none within free time or once it has left", () => {
    expect(one(extras()).storage).toEqual({ chargeableDays: 9, estimatedCzk: 1980 });
    expect(one(extras({ storage: { started: true, stopped: false, chargeableDays: 0, estimatedCzk: 0 } })).storage).toBeNull();
    expect(one(extras({ storage: { started: true, stopped: true, chargeableDays: 9, estimatedCzk: 1980 } })).storage).toBeNull();
    expect(one(extras(), { impRelease: at("2026-11-20T08:00:00Z") }).storage).toBeNull();
  });
});

describe("a container number", () => {
  it("is compared without spaces and hyphens, and its check digit is worked out", () => {
    expect(normalizeContainerNumber("msku 123 456-5")).toBe("MSKU1234565");
    expect(containerNumberCheck("MSKU 123 456-5")).toBe("ok");
    expect(containerNumberCheck("MSKU1234566")).toBe("check_digit");
    expect(containerNumberCheck("BOX A")).toBe("not_iso");
    expect(containerNumberCheck("")).toBe("not_iso");
  });
});

describe("the sailing of a container's houses", () => {
  const a = { sailingId: "sa", serviceId: "sv", name: "MSC ANNA 123E" };
  const b = { sailingId: "sb", serviceId: "sv", name: "EVER GIVEN 9W" };
  it("is each sailing once, in the houses' order; none when Co-Loading was not asked", () => {
    const map = new Map([["s1", a], ["s2", b], ["s3", a]]);
    expect(sailingsOfHouses(["s3", null, "s2", "s1", "s9"], map)).toEqual([a, b]);
    expect(sailingsOfHouses(["s1"], undefined)).toEqual([]);
  });
});

describe("one warehouse container per box (database)", () => {
  const user = randomUUID();

  it("refuses a second live container with the same number, however it is typed, until the first has gated out", async () => {
    const c = randomUUID();
    const first = await records.createContainer(c, { number: "MSKU 123 456-5", equipment: "40' HC", direction: "Loading" }, user);
    expect(first).toMatchObject({ numberCheck: "ok", sailings: [] });
    await expect(records.createContainer(c, { number: "msku1234565", equipment: "40' HC", direction: "Loading" }, user)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/in the warehouse already/) });
    // Another company's box of the same number is its own.
    await expect(records.createContainer(randomUUID(), { number: "MSKU1234565", equipment: "40' HC", direction: "Loading" }, user)).resolves.toBeTruthy();
    // Another number may not be changed into it either; its own number may be saved again.
    const other = await records.createContainer(c, { number: "MSKU1234566", equipment: "40' HC", direction: "Loading" }, user);
    expect(other.numberCheck).toBe("check_digit");
    await expect(records.updateContainer(other.id, c, { number: "MSKU 1234565" }, user)).rejects.toMatchObject({ code: "failed_precondition" });
    await expect(records.updateContainer(first.id, c, { number: "MSKU1234565", seal: "S1" }, user)).resolves.toMatchObject({ container: { seal: "S1" } });
    // Two forms at once: one container.
    const race = await Promise.allSettled([1, 2].map(() => records.createContainer(c, { number: "TGHU 111 111-0", equipment: "20' DC", direction: "Unloading" }, user)));
    expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    // Once the first has gated out its number is free - and its gate-out is not voided while the second holds it
    // (review of fix step 4: the void brought back a second live container of the same number).
    const gone = await records.createContainer(c, { number: "MSCU 611 902-7", equipment: "40' HC", direction: "Unloading" }, user);
    await containerService.stamp(gone.id, c, user, "user", "gateIn");
    await containerService.recordCustomsUnload(gone.id, c, user, { how: "cleared", sealArrived: "none" });
    await containerService.stamp(gone.id, c, user, "user", "strippingStart");
    await containerService.stamp(gone.id, c, user, "user", "gateOut");
    const again = await records.createContainer(c, { number: "mscu6119027", equipment: "40' HC", direction: "Unloading" }, user);
    await expect(containerService.voidStamp(gone.id, c, user, "manager", "gateOut", "stamped on the wrong box")).rejects.toMatchObject({
      code: "failed_precondition",
      message: expect.stringMatching(/^Container mscu6119027 is in the warehouse again as another container/i),
    });
    await records.deleteContainer(again.id, c);
    expect((await containerService.voidStamp(gone.id, c, user, "manager", "gateOut", "stamped on the wrong box")).container.gateOutAt).toBeNull();
  });

  it("shows the sailing its houses are booked on, and plans the box to the company's Co-Loading share", async () => {
    forgetPlanningShares();
    const c = randomUUID();
    const [s1, s2] = [randomUUID(), randomUUID()];
    const imported = await warehouseImportService.importShipments(c, user, [s1, s2]);
    sailings.of = [{ shipmentId: s1, sailingId: "11111111-1111-4111-8111-111111111111", serviceId: "22222222-2222-4222-8222-222222222222", vessel: "MSC ANNA", voyage: "123E" }];
    const box = await records.createContainer(c, { number: "MSCU 611 902-7", equipment: "40' HC", direction: "Unloading" }, user);
    const withHouses = await containerService.addPositions(box.id, c, user, imported.map((r) => r.movementId!));
    expect(withHouses.sailings).toEqual([{ sailingId: "11111111-1111-4111-8111-111111111111", serviceId: "22222222-2222-4222-8222-222222222222", name: "MSC ANNA 123E" }]);
    // 90 % of 76.4 cbm, as the company set it in Co-Loading Settings.
    expect(withHouses.totals).toMatchObject({ capacityCbm: 68.8, planningPct: 90 });
    // Co-Loading not answering leaves the container without a sailing; the list still comes.
    sailings.fail = true;
    expect((await containerService.detail(box.id, c)).sailings).toEqual([]);
    sailings.fail = false;
    forgetPlanningShares();
  });
});
