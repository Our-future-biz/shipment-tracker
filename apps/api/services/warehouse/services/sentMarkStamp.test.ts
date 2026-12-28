import { beforeEach, describe, expect, it, vi } from "vitest";

// A "sent" mark saved field by field (the shipment's Warehouse tab, for a job with no position): who sent it and
// when are the server's, as on Warehouse's own Mark as sent, whatever the client wrote. Only the note is the
// client's. The section's reads and writes are replaced: no database, no Encore runtime.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock("encore.dev/config", () => ({ secret: () => () => "test-secret" }));
vi.mock("~encore/clients", () => ({}));
vi.mock("encore.dev/pubsub", () => ({ Topic: class { publish = vi.fn(); } }));
vi.mock("~encore/auth", () => ({ getAuthData: () => null }));
vi.mock("../db/db", () => ({ db: {} }));
vi.mock("./users", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./users")>()),
  userName: vi.fn(async (id: string) => (id === "user-eva" ? "Eva Nováková" : "")),
}));

import { stampSentMarks, warehouseService } from "./warehouse.service";
import { warehouseSectionRepository } from "../repositories/warehouseSection.repository";
import { warehouseTaskRepository } from "../repositories/warehouseTask.repository";

const COMPANY = "c0c0c0c0-0000-4000-8000-000000000000";
const SHIPMENT = "55555555-5555-4555-8555-555555555555";
const TASK = "66666666-6666-4666-8666-666666666666";
const AT = "2026-12-28T10:00:00.000Z";
// What any client could send: another name, another time.
const forged = JSON.stringify({ timestamp: "2020-01-01T00:00:00.000Z", note: "to the carrier", by: "The Director" });

const patchKeys = vi.spyOn(warehouseSectionRepository, "patchKeys");
const findLive = vi.spyOn(warehouseTaskRepository, "findLiveForShipment");
const findAny = vi.spyOn(warehouseTaskRepository, "findAny");
/** The changes the save wrote. */
const written = () => patchKeys.mock.calls[0]![3];
/** The mark as the server recorded it: sent by the caller, at the time of the save (since `before`), with the client's note. */
function expectSentNow(value: string, before: number) {
  const sent = JSON.parse(value) as { timestamp: string };
  expect(sent).toEqual({ timestamp: expect.any(String), note: "to the carrier", by: "Eva Nováková" });
  expect(Date.parse(sent.timestamp)).toBeGreaterThanOrEqual(before);
  expect(Date.parse(sent.timestamp)).toBeLessThanOrEqual(Date.now());
}

describe("a sent mark saved field by field", () => {
  beforeEach(() => {
    patchKeys.mockReset().mockResolvedValue({ row: { id: "row" } as never, conflicts: null });
    findLive.mockReset().mockResolvedValue(undefined as never);
    findAny.mockReset().mockResolvedValue({ id: TASK, shipmentId: SHIPMENT, deletedAt: null } as never);
  });

  it("names the caller and the server's time on the shipment's own section, and keeps the client's note", async () => {
    const before = Date.now();
    await warehouseService.patchSection(SHIPMENT, "job", COMPANY, [
      { key: "vgm_sent", value: forged, expected: "" },
      { key: "notes", value: "fragile", expected: "old" },
    ], "user-eva");
    const [mark, notes] = written();
    expectSentNow(mark!.value, before);
    // What the save is checked against stays the client's: a mark made meanwhile is still refused.
    expect(mark!.expected).toBe("");
    expect(notes).toEqual({ key: "notes", value: "fragile", expected: "old" });
  });

  it("does the same on the section of the shipment's position", async () => {
    findLive.mockResolvedValue({ id: TASK } as never);
    const before = Date.now();
    await warehouseService.patchSection(SHIPMENT, "job", COMPANY, [{ key: "survey_sent", value: forged, expected: "" }], "user-eva");
    expect(patchKeys.mock.calls[0]![0]).toEqual({ kind: "task", taskId: TASK, shipmentId: SHIPMENT });
    expectSentNow(written()[0]!.value, before);
  });

  it("stamps only a sent mark of Shipment Details being set", () => {
    const changes = [
      { key: "remeasurement_sent", value: "2026-10-14T11:00:00Z", expected: "" },
      { key: "survey_sent", value: "", expected: forged },
      { key: "notes", value: '{"by":"x"}', expected: "" },
    ];
    expect(stampSentMarks("job", changes, "Eva Nováková", AT)).toEqual([
      // A plain time has no note.
      { key: "remeasurement_sent", value: JSON.stringify({ timestamp: AT, note: "", by: "Eva Nováková" }), expected: "" },
      // Cleared stays cleared.
      changes[1],
      changes[2],
    ]);
    // Another section keeps any field as written: none of them is a mark.
    const customs = [{ key: "vgm_sent", value: forged, expected: "" }];
    expect(stampSentMarks("customs", customs, "Eva Nováková", AT)).toBe(customs);
  });
});
