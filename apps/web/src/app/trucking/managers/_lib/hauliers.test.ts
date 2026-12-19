import { describe, expect, it } from "vitest";
import { TAB_OWN_PARAMS } from "../../_lib/tabs";
import { managersHref, managersTabOf } from "./cockpit";
import { HAULIER_CHIPS } from "../../_lib/hauliers";
import { HAULIER_SIGNALS, NOT_SCREENED_HREF, haulierFigure, haulierSignalOf, haulierTripsHref } from "./hauliers";

describe("the address of the Hauliers and prices tab", () => {
  it("keeps its signal, and reads back what it wrote", () => {
    for (const { key } of HAULIER_SIGNALS) {
      const params = new URLSearchParams(managersHref({ tab: "hauliers", scope: null, signal: key }).split("?")[1]);
      expect([managersTabOf(params.get("tab")), haulierSignalOf(params.get("signal"))?.key]).toEqual(["hauliers", key]);
    }
    // "blocked" is a tile of the Money tab too; an unknown one is none.
    expect(haulierSignalOf("overdue")).toBeNull();
  });

  it("says who was never screened beside the sanctions matches, and nothing when that is not known (Owl Council 4, F11)", () => {
    const signals = { sanctions: 0, blocked: 0 } as never;
    expect([haulierFigure("sanctions", { signals, notScreened: 10 }), haulierFigure("sanctions", { signals, notScreened: 0 }), haulierFigure("blocked", { signals, notScreened: 10 })]).toEqual(["0 · 10 not screened", "0", "0"]);
    expect(haulierFigure("sanctions", { signals: { sanctions: null } as never, notScreened: null })).toBe("–");
    expect(HAULIER_CHIPS.map((c) => c.id)).toContain(new URLSearchParams(NOT_SCREENED_HREF.split("?")[1]).get("view"));
  });

  it("leads to the haulier's trips by a filter another tab drops", () => {
    for (const p of new URLSearchParams(haulierTripsHref("h1").split("?")[1]).keys()) expect(["tab", ...TAB_OWN_PARAMS]).toContain(p);
  });
});
