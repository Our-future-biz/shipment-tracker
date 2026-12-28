import { describe, expect, it } from "vitest";
import { SEARCH_RETRY_MS, searchRefetchInterval } from "./searchRefresh";

describe("searchRefetchInterval", () => {
  it("asks a failed or partial kind again while its results are shown", () => {
    expect(searchRefetchInterval({ shown: true, failing: true, notRead: false })).toBe(SEARCH_RETRY_MS);
    expect(searchRefetchInterval({ shown: true, failing: false, notRead: true })).toBe(SEARCH_RETRY_MS);
  });

  it("asks nothing again once the list is closed, whatever the text in the box", () => {
    expect(searchRefetchInterval({ shown: false, failing: true, notRead: false })).toBe(false);
    expect(searchRefetchInterval({ shown: false, failing: false, notRead: true })).toBe(false);
    expect(searchRefetchInterval({ shown: false, failing: true, notRead: true })).toBe(false);
  });

  it("asks a whole answer only when the text changes", () => {
    expect(searchRefetchInterval({ shown: true, failing: false, notRead: false })).toBe(false);
  });
});
