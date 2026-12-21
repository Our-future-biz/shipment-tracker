import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Tx } from "../repositories/warehouseSection.repository";
import type { ShipmentOutboxRecord } from "../schemas/shipmentOutbox.schema";

const repo = vi.hoisted(() => ({ enqueue: vi.fn(), markTakenBack: vi.fn() }));
vi.mock("../repositories/shipmentOutbox.repository", () => ({ shipmentOutboxRepository: repo }));

import { voidedDayOnShipment } from "./voidTakeBack.service";
import { takenBackWhenItLands } from "./voidTakeBack";

// What a void of a receipt or a tally says about the day it gave the shipment. The database side (the rows written,
// their delivery) is tests/voidTakeBack.test.ts; here the outbox repository is replaced and the clock pinned.

const NOW = new Date("2026-12-17T09:00:00.000Z");
const AT = NOW.toISOString();
const record = { companyId: "c1", id: "m1", shipmentId: "s1", positionRef: "WCZ2026121701" };
const actor = { userId: "manager-1", role: "manager" };
const tx = {} as Tx;

// The receipt's update, claimed by a delivery at this very moment (its claim runs a minute more).
const inFlight = {
  id: "r1",
  companyId: "c1",
  movementId: "m1",
  shipmentId: "s1",
  kind: "received",
  stamp: "receipt",
  payload: { warehouseReceivedDate: "2026-12-17" },
  status: "pending",
  attempts: 1,
  lockedUntil: new Date(NOW.getTime() + 60_000),
  createdAt: new Date(NOW.getTime() - 5_000),
} as unknown as ShipmentOutboxRecord;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  repo.enqueue.mockReset();
  repo.markTakenBack.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

// Review of system-29: on a record with a typed received day, a void while the update was on its way said nothing.
describe("a receipt voided while its update is on its way", () => {
  it("says the day is put right when it lands, also on a record whose typed day stays", async () => {
    const res = await voidedDayOnShipment(tx, record, [inFlight], actor, "received", "this receipt", AT, "Eva", "2026-12-15");
    const lands = takenBackWhenItLands("received", "this receipt", AT, "Eva");
    expect(res).toEqual({ events: [lands.event], notice: lands.notice, takesBack: false });
    // Nothing is queued or settled now: the landing does it (shipmentOutbox.service, onSent of a cancelled row).
    expect(repo.enqueue).not.toHaveBeenCalled();
    expect(repo.markTakenBack).not.toHaveBeenCalled();
  });

  it("says what caught it when nothing was voided", async () => {
    const res = await voidedDayOnShipment(tx, record, [inFlight], actor, "received", "the typed Received in warehouse date", AT, "Eva", "", "deleted");
    expect(res.events[0]!.detail).toBe("it was being sent from the typed Received in warehouse date when the record was deleted — if it reaches the shipment, the gate takes it back");
  });

  it("says the same on a record with no typed day", async () => {
    const res = await voidedDayOnShipment(tx, record, [inFlight], actor, "received", "this receipt", AT, "Eva");
    const lands = takenBackWhenItLands("received", "this receipt", AT, "Eva");
    expect(res).toEqual({ events: [lands.event], notice: lands.notice, takesBack: false });
  });

  it("says nothing when nothing reached the shipment and nothing is on its way", async () => {
    const waiting = { ...inFlight, attempts: 0, lockedUntil: null } as ShipmentOutboxRecord;
    expect(await voidedDayOnShipment(tx, record, [waiting], actor, "received", "this receipt", AT, "Eva", "2026-12-15")).toEqual({ events: [], notice: "", takesBack: false });
    // A claim that ran out is no delivery under way: the day may be there, and is asked about quietly.
    const ranOut = { ...inFlight, lockedUntil: new Date(NOW.getTime() - 1_000) } as ShipmentOutboxRecord;
    const res = await voidedDayOnShipment(tx, record, [ranOut], actor, "received", "this receipt", AT, "Eva", "2026-12-15");
    expect(res.events.map((e) => e.kind)).toEqual(["shipmentDayKept"]);
  });
});
