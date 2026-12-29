import { beforeEach, describe, expect, it, vi } from "vitest";

const read = vi.hoisted(() => vi.fn());
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
vi.mock("~encore/clients", () => ({ shipments: { _internalCoLoadingPlanningShare: read } }));

import { forgetPlanningShares, planningShareFor } from "../services/planningShare";

// The share of a box the warehouse plans to, asked of Co-Loading: kept for a minute, and what it
// falls back on when it cannot be read.

const MINUTE = 60_000;

describe("the planning share the warehouse uses", () => {
  beforeEach(() => {
    forgetPlanningShares();
    read.mockReset();
  });

  it("is kept for a minute, then read again", async () => {
    read.mockResolvedValueOnce({ planningVolumePct: 90 }).mockResolvedValueOnce({ planningVolumePct: 80 });
    expect(await planningShareFor("a", 0)).toBe(0.9);
    expect(await planningShareFor("a", MINUTE - 1)).toBe(0.9);
    expect(await planningShareFor("a", MINUTE)).toBe(0.8);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("when it cannot be read is the last one read for that company, and 85 % only when none ever was", async () => {
    read.mockResolvedValueOnce({ planningVolumePct: 90 }).mockRejectedValue(new Error("down"));
    expect(await planningShareFor("a", 0)).toBe(0.9);
    expect(await planningShareFor("a", 5 * MINUTE)).toBe(0.9);
    expect(await planningShareFor("b", 5 * MINUTE)).toBe(0.85);
    // Asked again at the next read, not kept for another minute.
    read.mockResolvedValue({ planningVolumePct: 70 });
    expect(await planningShareFor("a", 5 * MINUTE + 1)).toBe(0.7);
  });
});
