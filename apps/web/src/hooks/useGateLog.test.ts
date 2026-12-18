import { beforeEach, describe, expect, it, vi } from "vitest";

const warehouse = vi.hoisted(() => ({ gateMovementFollow: vi.fn(), gateMovementGet: vi.fn() }));
vi.mock("@/lib/api", () => ({ api: { warehouse } }));

import { followAllText, followChangedRecords, gateKeys, listUnread, readFollowed } from "./useGateLog";

// Mock test S21-117: a record opened follows its shipment first (a renumbered job's number, its customs status),
// not only on the 5-minute run or the job's Refresh - which is gone once released.
describe("readFollowed", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    warehouse.gateMovementGet.mockResolvedValue({ movement: { id: "m1" } });
  });

  it("follows the record's shipment without force, then reads the record", async () => {
    const order: string[] = [];
    warehouse.gateMovementFollow.mockImplementation(async () => {
      order.push("follow");
      return { changed: 1 };
    });
    warehouse.gateMovementGet.mockImplementation(async () => {
      order.push("get");
      return { movement: { id: "m1" } };
    });
    await expect(readFollowed("m1")).resolves.toEqual({ movement: { id: "m1" } });
    expect(warehouse.gateMovementFollow).toHaveBeenCalledWith({ id: "m1" });
    expect(order).toEqual(["follow", "get"]);
  });

  it("opens the record all the same when the follow fails (an archived record, Shipments down)", async () => {
    warehouse.gateMovementFollow.mockRejectedValue(new Error("Gate movement not found"));
    await expect(readFollowed("m1")).resolves.toEqual({ movement: { id: "m1" } });
    expect(warehouse.gateMovementGet).toHaveBeenCalledWith("m1");
  });

  // Review of system-22: a follow that moved the customs status or the job number showed only on the detail; the
  // Gate Log's row and the stock / bonded lists built from the record stayed as they were.
  it("says when the follow changed the record, once it is read, so the lists built from it are read again", async () => {
    const onChanged = vi.fn();
    warehouse.gateMovementFollow.mockResolvedValue({ changed: 1 });
    await readFollowed("m1", onChanged);
    expect(onChanged).toHaveBeenCalledTimes(1);

    onChanged.mockClear();
    warehouse.gateMovementFollow.mockResolvedValue({ changed: 0 });
    await readFollowed("m1", onChanged);
    warehouse.gateMovementFollow.mockRejectedValue(new Error("Shipments down"));
    await readFollowed("m1", onChanged);
    expect(onChanged).not.toHaveBeenCalled();
  });
});

describe("followChangedRecords", () => {
  it("is true only for a follow that changed a record", () => {
    expect(followChangedRecords({ changed: 1 })).toBe(true);
    expect(followChangedRecords({ changed: 3 })).toBe(true);
    expect(followChangedRecords({ changed: 0 })).toBe(false);
    expect(followChangedRecords(undefined)).toBe(false);
  });
});

// Test Council S3-Q4: the catch-up after a deploy says what it read and which records are still held.
describe("followAllText", () => {
  const held = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `m${i}`, ref: `WCZ${i}`, jobNumber: i === 0 ? "CZLCL1" : "", customer: "", lines: ["Customs: Cleared, but no release MRN recorded"] }));

  it("says how many were read and that none is held", () => {
    expect(followAllText({ read: 12, changed: 3, notRead: 0, more: false, held: [], heldCount: 0 })).toBe("12 linked records read from Shipments, 3 changed. none is held by Customs or the B/L line.");
  });

  it("names the held records with what holds them, and what could not be read", () => {
    const text = followAllText({ read: 1, changed: 0, notRead: 2, more: true, held: held(10), heldCount: 14 });
    expect(text).toContain("1 linked record read from Shipments, 0 changed");
    expect(text).toContain("2 could not be read (they are read again within 5 minutes)");
    expect(text).toContain("more are waiting — run it again");
    expect(text).toContain("14 still held by Customs or the B/L line: WCZ0 (CZLCL1) — Customs: Cleared, but no release MRN recorded · WCZ1 — ");
    expect(text).toContain("… and 6 more");
  });
});

// Test Council W14: a position's gate record read by its position (live or archived) is read again with the Gate Log.
describe("gateKeys.byTask", () => {
  it("sits under the Gate Log's key, apart from any record's own", () => {
    expect(gateKeys.byTask("t1").slice(0, gateKeys.all.length)).toEqual([...gateKeys.all]);
    expect(gateKeys.byTask("t1")).not.toEqual(gateKeys.one("t1"));
  });
});

describe("listUnread", () => {
  it("tells a list not read from one with nothing in it, a first read waiting for the network included (WHC-2566)", () => {
    expect(listUnread({ isError: true, isPending: false, fetchStatus: "idle" })).toBe("failed");
    expect(listUnread({ isError: false, isPending: true, fetchStatus: "paused" })).toBe("failed");
    expect(listUnread({ isError: false, isPending: true, fetchStatus: "fetching" })).toBe("loading");
    expect(listUnread({ isError: false, isPending: false, fetchStatus: "paused" })).toBe(null);
  });
});
