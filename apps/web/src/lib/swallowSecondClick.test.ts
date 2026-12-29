import { afterEach, describe, expect, it, vi } from "vitest";
import { doubleClickGuard, isSecondClick, swallowSecondClick } from "./swallowSecondClick";

afterEach(() => vi.useRealTimers());

const click = (detail: number) => Object.assign(new Event("click", { cancelable: true }), { detail });

describe("a button that adds a line on every click (SH31-1911)", () => {
  it("adds one line for a double-click and two for two clicks apart", () => {
    const second = doubleClickGuard();
    expect([second({ detail: 1, timeStamp: 1000 }), second({ detail: 1, timeStamp: 1100 }), second({ detail: 1, timeStamp: 1600 })]).toEqual([false, true, false]);
  });

  it("lets every press of a key through", () => {
    const second = doubleClickGuard();
    expect([second({ detail: 0, timeStamp: 1000 }), second({ detail: 0, timeStamp: 1050 })]).toEqual([false, false]);
  });
});

describe("a click beside a dialog the first click of a double-click opened (C-nove 3)", () => {
  it("is the second one by the browser's count, or by coming right after the dialog opened", () => {
    expect(isSecondClick(click(2))).toBe(true);
    for (const openFor of [40, 120, 250, 500]) expect(isSecondClick(click(1), openFor)).toBe(true);
  });

  it("closes the dialog when it comes later, or when it is a key", () => {
    expect(isSecondClick(click(1))).toBe(false);
    expect(isSecondClick(click(1), 700)).toBe(false);
    expect(isSecondClick(click(0), 40)).toBe(false);
    expect(isSecondClick(new Event("keydown"), 40)).toBe(false);
  });
});

describe("the second click of a double-click on a dialog's button", () => {
  it("is kept from what lies under the dialog; a click of its own, and a later one, are not", () => {
    vi.useFakeTimers();
    const target = new EventTarget();
    const under = vi.fn();
    swallowSecondClick(target as unknown as Window);
    const sent = (detail: number) => {
      const e = click(detail);
      target.dispatchEvent(e);
      return e.defaultPrevented;
    };
    under(sent(2));
    under(sent(1));
    vi.advanceTimersByTime(501);
    under(sent(2));
    expect(under.mock.calls.map(([kept]) => kept)).toEqual([true, false, false]);
  });

  it("is kept back also as a click of its own where the dialog moves to its next step; a key is not", () => {
    vi.useFakeTimers();
    const target = new EventTarget();
    swallowSecondClick(target as unknown as Window, { everyClick: true });
    const kept = (detail: number) => {
      const e = click(detail);
      target.dispatchEvent(e);
      return e.defaultPrevented;
    };
    expect([kept(1), kept(2), kept(0)]).toEqual([true, true, false]);
    vi.advanceTimersByTime(501);
    expect(kept(1)).toBe(false);
  });
});
