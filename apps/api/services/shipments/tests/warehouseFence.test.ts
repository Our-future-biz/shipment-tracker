import { describe, expect, it } from "vitest";
import { changesWarehouseDates, gateWroteDay, holdsVoidedDay, isWarehouseDayKind, TAKE_BACK_FIELD } from "../lib/warehouseFence";

// Test Council S3-04: a stamp voided at the gate takes its own day back - nobody can correct it in Shipments on a switched job.
// Review of fix step 4, Minor 2: a void never empties a day a person typed, though it be the stamp's own day.
describe("a day the gate's own delivery wrote", () => {
  const since = new Date("2026-11-27T08:00:00Z");
  const line = (newValue: string | null, at: string) => ({ newValue, changedAt: new Date(at) });

  it("is the newest history line of the day, setting that day, written since the stamp's update was queued", () => {
    expect(gateWroteDay(line("2026-11-27", "2026-11-27T08:00:02Z"), "2026-11-27", since)).toBe(true);
    // The two services' clocks may stand a little apart.
    expect(gateWroteDay(line("2026-11-27", "2026-11-27T07:59:30Z"), "2026-11-27", since)).toBe(true);
  });

  it("is not a day typed before the stamp (the stamp sending the same day again leaves no line), nor one with no history", () => {
    expect(gateWroteDay(line("2026-11-27", "2026-11-27T06:00:00Z"), "2026-11-27", since)).toBe(false);
    expect(gateWroteDay(undefined, "2026-11-27", since)).toBe(false);
    expect(gateWroteDay(line("2026-11-28", "2026-11-27T09:00:00Z"), "2026-11-27", since)).toBe(false);
    expect(gateWroteDay(line(null, "2026-11-27T09:00:00Z"), "2026-11-27", since)).toBe(false);
  });
});

describe("the day a voided gate stamp takes back", () => {
  it("is emptied only while the shipment still holds exactly that day", () => {
    expect(holdsVoidedDay("2026-11-27", "2026-11-27")).toBe(true);
    expect(holdsVoidedDay("2026-11-27T00:00:00.000Z", " 2026-11-27 ")).toBe(true);
    // Another stamp, or a person before the switch, set another day meanwhile: it stays.
    expect(holdsVoidedDay("2026-11-28", "2026-11-27")).toBe(false);
    // Nothing to take back, and never a blanket clear.
    expect(holdsVoidedDay(null, "2026-11-27")).toBe(false);
    expect(holdsVoidedDay("", "")).toBe(false);
    expect(holdsVoidedDay("2026-11-27", "")).toBe(false);
  });

  it("is Warehouse Received or Warehouse Released, nothing else", () => {
    expect(TAKE_BACK_FIELD).toEqual({ received: "warehouseReceivedDate", released: "warehouseReleasedDate" });
    expect(isWarehouseDayKind("received")).toBe(true);
    expect(isWarehouseDayKind("released")).toBe(true);
    expect(isWarehouseDayKind("etaWarehouse")).toBe(false);
  });
});

// Owl Council 2, M6 / T2: the fence asks Warehouse Concept only when a save changes a warehouse date.

describe("a save that changes the job's warehouse dates", () => {
  const job = { warehouseReceivedDate: "2026-11-10", warehouseReleasedDate: null };

  it("is one that sets, moves or clears Warehouse Received or Warehouse Released", () => {
    expect(changesWarehouseDates(job, { warehouseReleasedDate: "2026-11-20" })).toBe(true);
    expect(changesWarehouseDates(job, { warehouseReceivedDate: "2026-11-09" })).toBe(true);
    expect(changesWarehouseDates(job, { warehouseReceivedDate: "" })).toBe(true);
    expect(changesWarehouseDates(job, { warehouseReceivedDate: null })).toBe(true);
  });

  it("is not one that leaves them out or sends them back as they are, however written", () => {
    expect(changesWarehouseDates(job, { vessel: "SEASPAN" })).toBe(false);
    expect(changesWarehouseDates(job, { warehouseReceivedDate: " 2026-11-10 ", warehouseReleasedDate: "" })).toBe(false);
    expect(changesWarehouseDates(job, { warehouseReceivedDate: "2026-11-10T00:00:00.000Z", warehouseReleasedDate: null })).toBe(false);
  });
});
