import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { KeyboardEvent } from "react";
import { tabOutOfList } from "./tabOutOfList";

// No page in these tests: the few things tabOutOfList reads of one are stood in for.
class FakeInput {
  type = "text";
  disabled = false;
  tabIndex = 0;
  shown = true;
  focus = vi.fn();
  select = vi.fn();
  getClientRects = () => (this.shown ? [{}] : []);
}

const before = new FakeInput();
const picker = new FakeInput();
const hidden = new FakeInput();
const after = new FakeInput();

const press = (over: Record<string, unknown> = {}) =>
  tabOutOfList({ key: "Tab", defaultPrevented: true, shiftKey: false, target: picker, ...over } as unknown as KeyboardEvent<HTMLElement>);

beforeEach(() => {
  vi.useFakeTimers();
  hidden.shown = false;
  vi.stubGlobal("HTMLInputElement", FakeInput);
  vi.stubGlobal("document", { querySelectorAll: () => [before, picker, hidden, after] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("a Tab in a picker with its list open", () => {
  it("goes on to the next field shown, its text picked out", () => {
    press();
    vi.runAllTimers();
    expect(after.focus).toHaveBeenCalledOnce();
    expect(after.select).toHaveBeenCalledOnce();
    expect(hidden.focus).not.toHaveBeenCalled();
  });

  it("goes back with Shift", () => {
    press({ shiftKey: true });
    vi.runAllTimers();
    expect(before.focus).toHaveBeenCalledOnce();
  });

  it("leaves another key, and a Tab the browser moves on by itself, alone", () => {
    press({ key: "Enter" });
    press({ defaultPrevented: false });
    vi.runAllTimers();
    expect(after.focus).not.toHaveBeenCalled();
  });
});
