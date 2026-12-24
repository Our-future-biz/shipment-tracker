import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { confirmLeave, confirmLeaveApp, dirtyScreens, isLeavingApp, savingScreens, stayAfterAll, unguardScreen } from "./confirmLeave";

describe("leaving a screen with unsaved changes", () => {
  const confirm = vi.fn<(text: string) => boolean>();
  beforeEach(() => {
    confirm.mockReset();
    dirtyScreens.clear();
    vi.stubGlobal("window", { confirm, location: { origin: "https://app.test", pathname: "/loading-planner/1/", search: "?tab=a" } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("asks nothing while nothing is unsaved", () => {
    expect(confirmLeave("/search?q=x")).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("asks before another page, and stays on a no", () => {
    dirtyScreens.add("plan");
    confirm.mockReturnValue(false);
    expect(confirmLeave("/search?q=x")).toBe(false);
    expect(dirtyScreens.size).toBe(1);
    confirm.mockReturnValue(true);
    expect(confirmLeave("/loading-planner/2")).toBe(true);
    expect(dirtyScreens.size).toBe(0);
  });

  it("asks before another tab of the page, and where the page to open is not said", () => {
    confirm.mockReturnValue(false);
    dirtyScreens.add("plan");
    expect(confirmLeave("/loading-planner/1?tab=b")).toBe(false);
    expect(confirmLeave()).toBe(false);
  });

  it("asks nothing for the page already open, and goes on guarding it", () => {
    dirtyScreens.add("plan");
    expect(confirmLeave("/loading-planner/1?tab=a")).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    expect(dirtyScreens.size).toBe(1);
  });

  it("asks before the whole app is left, and leaves nothing done on a no (LP30-0213)", () => {
    dirtyScreens.add("plan");
    confirm.mockReturnValue(false);
    expect(confirmLeaveApp()).toBe(false);
    expect(isLeavingApp()).toBe(false);
    expect(dirtyScreens.size).toBe(1);
    confirm.mockReturnValue(true);
    expect(confirmLeaveApp()).toBe(true);
    expect(isLeavingApp()).toBe(true);
  });

  it("guards the page again when Back brings it back and it stays open", () => {
    dirtyScreens.add("plan");
    confirm.mockReturnValue(true);
    expect(confirmLeaveApp()).toBe(true);
    expect(dirtyScreens.size).toBe(0);
    stayAfterAll();
    expect(isLeavingApp()).toBe(false);
    expect([...dirtyScreens]).toEqual(["plan"]);
  });

  it("does not guard again a screen that was gone before the page came back (signed out, then Back)", () => {
    dirtyScreens.add("invoicing-details");
    confirm.mockReturnValue(true);
    expect(confirmLeaveApp()).toBe(true);
    unguardScreen("invoicing-details");
    stayAfterAll();
    expect(dirtyScreens.size).toBe(0);
  });

  it("asks before the app is left while a save is on its way, but not before another page is opened", () => {
    savingScreens.add("invoicing-details");
    try {
      confirm.mockReturnValue(false);
      expect(confirmLeave("/dashboard")).toBe(true);
      expect(confirm).not.toHaveBeenCalled();
      expect(confirmLeaveApp()).toBe(false);
      expect(isLeavingApp()).toBe(false);
    } finally {
      savingScreens.clear();
    }
  });
});
