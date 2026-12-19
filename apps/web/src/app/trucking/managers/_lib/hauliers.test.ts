import { describe, expect, it } from "vitest";
import { TAB_OWN_PARAMS } from "../../_lib/tabs";
import { managersHref, managersTabOf } from "./cockpit";
import { HAULIER_SIGNALS, haulierSignalOf, haulierTripsHref } from "./hauliers";

describe("the address of the Hauliers and prices tab", () => {
  it("keeps its signal, and reads back what it wrote", () => {
    for (const { key } of HAULIER_SIGNALS) {
      const params = new URLSearchParams(managersHref({ tab: "hauliers", scope: null, signal: key }).split("?")[1]);
      expect([managersTabOf(params.get("tab")), haulierSignalOf(params.get("signal"))?.key]).toEqual(["hauliers", key]);
    }
    // "blocked" is a tile of the Money tab too; an unknown one is none.
    expect(haulierSignalOf("overdue")).toBeNull();
  });

  it("leads to the haulier's trips by a filter another tab drops", () => {
    for (const p of new URLSearchParams(haulierTripsHref("h1").split("?")[1]).keys()) expect(["tab", ...TAB_OWN_PARAMS]).toContain(p);
  });
});
