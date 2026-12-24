import { afterEach, describe, expect, it, vi } from "vitest";
import { swallowSecondClick } from "./swallowSecondClick";

afterEach(() => vi.useRealTimers());

const click = (detail: number) => Object.assign(new Event("click", { cancelable: true }), { detail });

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
});
