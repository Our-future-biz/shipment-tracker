import { beforeEach, describe, expect, it, vi } from "vitest";

// What two windows on one shipment do to each other (SHP-2433, 2540, 2543), and what a deleted shipment's
// page is served (SHP-2588). The repositories and clients are replaced: no database, no Encore runtime.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock("encore.dev/config", () => ({ secret: () => () => "test-secret" }));
vi.mock("encore.dev/pubsub", () => ({ Topic: class { publish = vi.fn(); } }));
vi.mock("~encore/auth", () => ({ getAuthData: () => null }));
vi.mock("../db/db", () => ({ db: {} }));
const { jobRef, sections } = vi.hoisted(() => ({
  jobRef: vi.fn(),
  sections: { findPickup: vi.fn(), upsertPickupRows: vi.fn(), markSent: vi.fn() },
}));
vi.mock("~encore/clients", () => ({ shipments: { _internalShipmentJobRef: jobRef } }));
vi.mock("../repositories/warehouseSection.repository", () => ({ warehouseSectionRepository: sections }));
vi.mock("../repositories/warehouseTask.repository", () => ({ warehouseTaskRepository: { findLiveForShipment: vi.fn(async () => null) } }));
vi.mock("./users", () => ({ userName: vi.fn(async () => "Eva"), isManager: vi.fn(() => true) }));

import { informedMeanwhile, warehouseService } from "./warehouse.service";
import { pickupRowsChanged, pinMadeMeanwhile, type PickupRow } from "./pickupPin";
import { onlyContainer } from "./osd";

const SHIPMENT = "11111111-1111-4111-8111-111111111111";
const row = (haulier: string, more: Partial<PickupRow> = {}): PickupRow => ({ haulier, licensePlate: "", driver: "", ...more });
const json = (...rows: PickupRow[]) => JSON.stringify(rows);

beforeEach(() => {
  vi.clearAllMocks();
  sections.findPickup.mockResolvedValue({ id: "p1", section: "pickup" });
});

describe("pick-up rows a colleague saved meanwhile (SHP-2543)", () => {
  // The repository hands `check` the rows as stored, under the lock.
  const storedIs = (...stored: PickupRow[]) => sections.upsertPickupRows.mockImplementation(async (_s, _c, rows, check) => (check?.(rows ?? stored, stored), { id: "p1" }));

  it("are not written over: the save is refused, naming the colleague", async () => {
    storedIs(row("TEST A"));
    await expect(warehouseService.upsertPickupRows(SHIPMENT, "c1", { rows: json(row("TEST B")) }, "[]")).rejects.toMatchObject({ code: "aborted", message: expect.stringMatching(/A colleague saved the pick-up details meanwhile/) });
    await expect(warehouseService.upsertPickupRows(SHIPMENT, "c1", { rows: json(row("TEST B")) }, json(row("TEST A")))).resolves.toBeTruthy();
    // A page still open from before it was asked says nothing of what it read.
    await expect(warehouseService.upsertPickupRows(SHIPMENT, "c1", { rows: json(row("TEST B")) })).resolves.toBeTruthy();
    await expect(warehouseService.upsertPickupRows(SHIPMENT, "c1", { rows: "[]" }, "not json")).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("are the typed ones only: a trip's row, an empty row or the same rows are no conflict", () => {
    const trip = row("Trucker", { source: { kind: "trucking", tripRef: "LCZ1" } });
    expect(pickupRowsChanged([trip, row("A")], [row("A"), row("")], [row("B")])).toBe(false);
    expect(pickupRowsChanged([row("B")], [row("A")], [row("B ")])).toBe(false);
    expect(pickupRowsChanged([row("C")], [row("A")], [row("B")])).toBe(true);
  });

  it("stay as stored when only who collects is saved", async () => {
    storedIs(row("TEST A"));
    await warehouseService.upsertPickupRows(SHIPMENT, "c1", { collection: "customer" });
    expect(sections.upsertPickupRows).toHaveBeenCalledWith(SHIPMENT, "c1", null, expect.any(Function), "customer");
    await expect(warehouseService.upsertPickupRows(SHIPMENT, "c1", {})).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(warehouseService.upsertPickupRows(SHIPMENT, "c1", { collection: "nobody" })).rejects.toMatchObject({ code: "invalid_argument" });
  });
});

describe("a PIN made meanwhile (SHP-2540)", () => {
  const stored = { pinCreatedAt: "2026-12-27T13:05:00.000Z", pinCreatedBy: "Eva Clerk" };
  it("refuses a second one from a page that did not see it, saying by whom and when", () => {
    expect(pinMadeMeanwhile(stored, "")).toMatch(/^A PIN was made meanwhile by Eva Clerk on 27\/12\/2026, 14:05/);
    expect(pinMadeMeanwhile(stored, "2026-12-27T12:00:00.000Z")).not.toBeNull();
  });
  it("lets a new one be made on fresh data, for the first one, and from an older page", () => {
    expect(pinMadeMeanwhile(stored, stored.pinCreatedAt)).toBeNull();
    expect(pinMadeMeanwhile({ pinCreatedAt: "", pinCreatedBy: "" }, "")).toBeNull();
    expect(pinMadeMeanwhile(stored, undefined)).toBeNull();
  });
});

describe("Operations informed meanwhile (SHP-2433)", () => {
  const at = "2026-12-27T13:05:00.000Z";
  const data = { inform_operations_sent: at, inform_operations_sent_history: [{ at, by: "Petr" }] };

  it("are not informed again from a page that did not see it, by whom and when being said", () => {
    expect(informedMeanwhile(data, "")).toBe("Operations were informed meanwhile by Petr on 27/12/2026, 14:05 — inform again only if needed");
    expect(informedMeanwhile(data, at)).toBeNull();
    expect(informedMeanwhile(null, "")).toBeNull();
    expect(informedMeanwhile(data, undefined)).toBeNull();
  });

  it("the shipment's route refuses it before anything is recorded or posted", async () => {
    const written = vi.fn();
    sections.markSent.mockImplementation(async (_o, _s, _c, _k, _v, _e, _after, check) => (check?.(data), written()));
    await expect(warehouseService.informOperationsByShipment(SHIPMENT, "", "c1", "u1", "")).rejects.toMatchObject({ code: "aborted" });
    expect(written).not.toHaveBeenCalled();
  });
});

describe("a section read by its shipment (SHP-2588)", () => {
  it("is none once the shipment is deleted, and is asked for only when there is a row", async () => {
    jobRef.mockResolvedValueOnce({ jobNumber: null });
    expect(await warehouseService.sectionForShipment(SHIPMENT, "pickup", "c1")).toBeNull();
    jobRef.mockResolvedValueOnce({ jobNumber: "CZ1" });
    expect(await warehouseService.sectionForShipment(SHIPMENT, "pickup", "c1")).toMatchObject({ id: "p1" });
    sections.findPickup.mockResolvedValue(null);
    expect(await warehouseService.sectionForShipment(SHIPMENT, "pickup", "c1")).toBeNull();
    expect(jobRef).toHaveBeenCalledTimes(2);
  });

  it("is still shown when Shipments cannot be asked", async () => {
    jobRef.mockRejectedValueOnce(new Error("down"));
    expect(await warehouseService.sectionForShipment(SHIPMENT, "pickup", "c1")).toMatchObject({ id: "p1" });
  });
});

describe("the container an exception's message names when none was picked (SHP-2573)", () => {
  it("is the record's own, when it names one only", () => {
    expect(onlyContainer(" TGHU7654321 ")).toBe("TGHU7654321");
    expect(onlyContainer("TGHU7654321, MSCU1234560")).toBe("");
    expect(onlyContainer("TGHU7654321 MSCU1234560")).toBe("");
    expect(onlyContainer("")).toBe("");
    expect(onlyContainer(null)).toBe("");
  });
});
