import { afterEach, describe, expect, it, vi } from "vitest";
import { isPlainClick, pushQuery, replaceQuery, replaceSearchParams } from "./urlParams";

function fakeWindow(search: string) {
  const replaceState = vi.fn();
  vi.stubGlobal("window", { location: { search }, history: { replaceState } });
  return replaceState;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("replaceSearchParams", () => {
  it("sets and removes parameters, keeping the others", () => {
    const replaceState = fakeWindow("?tab=overdue&q=x");
    replaceSearchParams("/accounts-payable", { invoice: "abc", tab: null });
    expect(replaceState).toHaveBeenCalledWith(null, "", "/accounts-payable?q=x&invoice=abc");
  });

  it("leaves the bare path when nothing is left", () => {
    const replaceState = fakeWindow("?invoice=abc");
    replaceSearchParams("/accounts-payable", { invoice: null, tab: "" });
    expect(replaceState).toHaveBeenCalledWith(null, "", "/accounts-payable");
  });
});

describe("pushQuery", () => {
  it("adds a step to the history", () => {
    const pushState = vi.fn();
    vi.stubGlobal("window", { history: { pushState } });
    pushQuery("/master-jobs", new URLSearchParams("q=a&open=m1"));
    pushQuery("/master-jobs", new URLSearchParams());
    expect(pushState.mock.calls).toEqual([[null, "", "/master-jobs?q=a&open=m1"], [null, "", "/master-jobs"]]);
  });
});

describe("isPlainClick", () => {
  it("leaves a click for a new tab to the browser", () => {
    const click = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };
    expect(isPlainClick(click)).toBe(true);
    for (const other of [{ button: 1 }, { metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }]) expect(isPlainClick({ ...click, ...other })).toBe(false);
  });
});

describe("replaceQuery", () => {
  it("writes the query as given, repeated parameters included", () => {
    const replaceState = fakeWindow("?old=1");
    replaceQuery("/customers", new URLSearchParams("q=alfa&f.city=a&f.city=b"));
    expect(replaceState).toHaveBeenCalledWith(null, "", "/customers?q=alfa&f.city=a&f.city=b");
    replaceQuery("/customers", new URLSearchParams());
    expect(replaceState).toHaveBeenLastCalledWith(null, "", "/customers");
  });
});
