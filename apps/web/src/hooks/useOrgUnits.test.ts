import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", () => ({ api: {} }));

import { readAgain } from "./useOrgUnits";

const OWN = ["departments"];
const client = (own: () => Promise<void>) => ({ invalidateQueries: vi.fn((f?: { queryKey?: readonly unknown[] }) => (f?.queryKey === OWN ? own() : new Promise<void>(() => {}))) });

describe("the org units' lists after a write", () => {
  afterEach(() => vi.useRealTimers());

  it("holds a saved write until its own list is read, not the others", async () => {
    let done = () => {};
    const qc = client(() => new Promise<void>((resolve) => (done = resolve)));
    const ended = vi.fn();
    const waiting = Promise.resolve(readAgain(qc, OWN, [["noticeboard"]])({}, null)).then(ended);
    await Promise.resolve();
    expect(qc.invalidateQueries).toHaveBeenCalledTimes(2);
    expect(ended).not.toHaveBeenCalled();
    done();
    await waiting;
    expect(ended).toHaveBeenCalled();
  });

  it("lets a saved write go when the list can't be read or takes too long", async () => {
    await expect(readAgain(client(() => Promise.reject(new Error("offline"))), OWN, [])({}, null)).resolves.toBeUndefined();
    vi.useFakeTimers();
    const slow = readAgain(client(() => new Promise<void>(() => {})), OWN, [])({}, null);
    await vi.advanceTimersByTimeAsync(5000);
    await expect(slow).resolves.toBeUndefined();
  });

  it("reads the lists after a refused write too, without waiting for them", () => {
    const qc = client(() => new Promise<void>(() => {}));
    expect(readAgain(qc, OWN, [])(undefined, new Error("not found"))).toBeUndefined();
    expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: OWN });
  });
});
