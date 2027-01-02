import type { KeyboardEvent } from "react";
import { describe, expect, it, vi } from "vitest";
import { lockOnEnter, openOnKey } from "./rowLock";

// A key pressed in an element that sits in `inside` ("button", "a", ".ant-select"), or in a plain field. `closedText`: that select is a text whose suggestions are closed.
const press = (key: string, inside?: string, closedText = false) => {
  const target = { blur: vi.fn(), closest: (selector: string) => (inside && selector.split(", ").includes(inside) ? { matches: () => closedText } : null) };
  return { key, target, preventDefault: vi.fn() } as unknown as KeyboardEvent<HTMLElement> & { target: typeof target };
};

describe("the keyboard on a row that locks", () => {
  it("locks the open row on Enter in a field, and leaves Enter on an icon to the icon (fault 126)", () => {
    const close = vi.fn();
    lockOnEnter(close)(press("Enter", "button"));
    lockOnEnter(close)(press("Enter", ".ant-select"));
    lockOnEnter(close)(press("a"));
    expect(close).not.toHaveBeenCalled();
    const e = press("Enter");
    lockOnEnter(close)(e);
    expect(e.target.blur).toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("locks it on Enter in the Vendor once its list is closed; with the list open Enter picks", () => {
    const close = vi.fn();
    lockOnEnter(close)(press("Enter", ".ant-select", false));
    expect(close).not.toHaveBeenCalled();
    const e = press("Enter", ".ant-select", true);
    lockOnEnter(close)(e);
    expect(e.target.blur).toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("opens a locked row on Enter or F2 in a field, not on its icons or by Tab (fault 219)", () => {
    const open = vi.fn();
    openOnKey(open)(press("Tab"));
    openOnKey(open)(press("Enter", "button"));
    openOnKey(open)(press("Enter", "a"));
    expect(open).not.toHaveBeenCalled();
    openOnKey(open)(press("Enter"));
    openOnKey(open)(press("F2"));
    expect(open).toHaveBeenCalledTimes(2);
  });
});
