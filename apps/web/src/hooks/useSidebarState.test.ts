import { describe, expect, it } from "vitest";
import { isMenuShortcut } from "./useSidebarState";

const press = (over: Partial<Parameters<typeof isMenuShortcut>[0]> = {}) => isMenuShortcut({ key: "[", ctrlKey: false, metaKey: false, altKey: false, ...over });

describe("the menu's shortcut [", () => {
  it("is taken as a Czech keyboard types it: right Alt (Ctrl and Alt on Windows) or Option", () => {
    expect(press()).toBe(true);
    expect(press({ ctrlKey: true, altKey: true })).toBe(true);
    expect(press({ altKey: true })).toBe(true);
  });

  it("is not another program's shortcut, nor another key", () => {
    expect(press({ ctrlKey: true })).toBe(false);
    expect(press({ metaKey: true })).toBe(false);
    expect(press({ key: "f", altKey: true })).toBe(false);
  });
});
