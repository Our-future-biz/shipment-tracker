import { describe, expect, it, vi } from "vitest";
import { SharedReads } from "../lib/sharedReads";

const T0 = new Date("2026-12-18T08:00:00Z");
const after = (s: number) => new Date(T0.getTime() + s * 1000);

describe("a read shared by a company (Owl Council 4, K33)", () => {
  it("is asked once for everybody inside the time, and again after it or after a change", async () => {
    const load = vi.fn(async () => load.mock.calls.length);
    const reads = new SharedReads<number>(30);
    expect(await Promise.all([reads.read("c1", "a", load, T0), reads.read("c1", "a", load, T0)])).toEqual([{ value: 1, at: T0 }, { value: 1, at: T0 }]);
    expect(await reads.read("c1", "a", load, after(29))).toEqual({ value: 1, at: T0 });
    expect(await reads.read("c1", "b", load, after(29))).toEqual({ value: 2, at: after(29) });
    expect(await reads.read("c1", "b", load, after(59))).toEqual({ value: 3, at: after(59) });
  });

  it("is never another company's", async () => {
    const reads = new SharedReads<string>(30);
    await reads.read("c1", "a", async () => "theirs", T0);
    expect((await reads.read("c2", "a", async () => "ours", T0)).value).toBe("ours");
  });

  it("keeps no failure, and nothing it is told not to keep", async () => {
    const reads = new SharedReads<string>(30, (v) => v !== "part");
    await expect(reads.read("c1", "a", async () => Promise.reject(new Error("down")), T0)).rejects.toThrow("down");
    expect((await reads.read("c1", "a", async () => "part", T0)).value).toBe("part");
    expect((await reads.read("c1", "a", async () => "whole", T0)).value).toBe("whole");
    expect((await reads.read("c1", "a", async () => "later", after(1))).value).toBe("whole");
  });
});
