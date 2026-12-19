import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BEAT_MS, createBeat } from "./bellBeat";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("reads everything due on the same beat, whenever it joined, and stops when the last one leaves", () => {
  const beat = createBeat(() => false);
  const [often, rarely] = [vi.fn(), vi.fn()];
  const leave = beat({ everyMs: 15_000, read: often });
  vi.advanceTimersByTime(BEAT_MS + 7_000);
  const leaveToo = beat({ everyMs: 60_000, read: rarely });
  vi.advanceTimersByTime(BEAT_MS * 3);
  expect([often.mock.calls.length, rarely.mock.calls.length]).toEqual([4, 1]);
  expect(often.mock.invocationCallOrder[3]! + 1).toBe(rarely.mock.invocationCallOrder[0]);
  leave();
  leaveToo();
  expect(vi.getTimerCount()).toBe(0);
});

it("asks nothing while nobody looks at the page", () => {
  let hidden = true;
  const beat = createBeat(() => hidden);
  const read = vi.fn();
  beat({ everyMs: 15_000, read });
  vi.advanceTimersByTime(BEAT_MS * 4);
  expect(read).not.toHaveBeenCalled();
  hidden = false;
  vi.advanceTimersByTime(BEAT_MS);
  expect(read).toHaveBeenCalledTimes(1);
});
