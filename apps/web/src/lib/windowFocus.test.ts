import { afterEach, describe, expect, it, vi } from "vitest";
import { onReturn } from "./windowFocus";

describe("coming back to the window (COL-2619)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is the tab shown again and the window clicked, until it is stopped", () => {
    vi.stubGlobal("window", new EventTarget());
    const back = vi.fn();
    const stop = onReturn(back);
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("visibilitychange"));
    expect(back).toHaveBeenCalledTimes(2);
    stop!();
    window.dispatchEvent(new Event("focus"));
    expect(back).toHaveBeenCalledTimes(2);
  });

  it("listens to nothing without a browser", () => {
    vi.stubGlobal("window", undefined);
    expect(onReturn(vi.fn())).toBeUndefined();
  });
});
