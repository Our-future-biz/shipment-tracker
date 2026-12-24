import { describe, expect, it } from "vitest";
import type { FxOverview } from "./fxShared";
import { nextPullText, nothingNewText, syncWarningText } from "./syncTexts";

const TODAY = "2026-12-23";
const sync = (over: Partial<FxOverview["sync"]> = {}): FxOverview["sync"] => ({
  state: "waiting", latestFixing: "2026-12-22", expectedFixing: "2026-12-23", lastRunAt: null, lastRunStatus: null,
  lastSuccessAt: null, lastError: "", nextPullDate: TODAY, nextPullTime: "15:30", ...over,
});

describe("what the page says of the ČNB import", () => {
  it("names the next pull as it really is, days away before the holidays too", () => {
    expect(nextPullText(sync(), TODAY)).toBe("today at 15:30");
    expect(nextPullText(sync({ nextPullDate: "2026-12-28", nextPullTime: "15:00" }), TODAY)).toBe("on 28.12.2026 at 15:00");
  });

  it("names the fixing it waits for, not today's", () => {
    expect(syncWarningText(sync({ state: "ok" }), TODAY)).toBeNull();
    expect(syncWarningText(sync(), TODAY)).toBe(
      "The ČNB fixing of 23.12.2026 is not in yet. The tool tries again today at 15:30; until then the 22.12.2026 fixing applies.",
    );
  });

  it("names no fixing when none was ever stored", () => {
    expect(syncWarningText(sync({ state: "failed", latestFixing: null, lastError: "Could not reach ČNB" }), TODAY)).toBe(
      "No ČNB rates are stored yet. The last import failed (Could not reach ČNB). The tool tries again today at 15:30.",
    );
    expect(syncWarningText(sync({ state: "empty", latestFixing: null }), TODAY)).toContain("Use Sync now");
  });

  it("calls the rates current only when the fixing due by now is stored", () => {
    expect(nothingNewText("2026-12-23", "2026-12-23")).toContain("already current");
    expect(nothingNewText("2026-12-22", "2026-12-23")).toBe("ČNB has not published a newer fixing yet — the newest is 22.12.2026");
  });
});
