import { describe, expect, it } from "vitest";
import { staleSince } from "./staleSince";

describe("staleSince", () => {
  const fresh = { data: {}, isError: false, fetchStatus: "idle", dataUpdatedAt: 1000 };

  it("is null while the data is fresh, a refresh on its way included", () => {
    expect(staleSince(fresh)).toBeNull();
    expect(staleSince({ ...fresh, fetchStatus: "fetching" })).toBeNull();
  });

  it("gives when the data was read once a refresh failed or waits for the network", () => {
    expect(staleSince({ ...fresh, isError: true })).toBe(1000);
    expect(staleSince({ ...fresh, fetchStatus: "paused" })).toBe(1000);
  });

  it("leaves a load that never succeeded to its own message", () => {
    expect(staleSince({ data: undefined, isError: true, fetchStatus: "idle", dataUpdatedAt: 0 })).toBeNull();
  });
});
