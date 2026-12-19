import { describe, expect, it } from "vitest";
import { cockpitCards } from "@/components/cockpit/CockpitCard";
import { consignmentViewOf } from "../../_lib/consignments";
import { TAB_OWN_PARAMS } from "../../_lib/tabs";
import { LIST_TILES, SIGNAL_FAMILIES, cardShown, listHref, managersHref, scopeOf, signalFigure, signalOf } from "./cockpit";

describe("the address of Trucking → Managers", () => {
  it("keeps FTL / LTL and the signal, and reads back what it wrote", () => {
    expect(managersHref({ scope: null, signal: null })).toBe("/trucking/managers");
    const href = managersHref({ scope: "LTL", signal: "podMissing" });
    expect(href).toBe("/trucking/managers?scope=LTL&signal=podMissing");
    const params = new URLSearchParams(href.split("?")[1]);
    expect(scopeOf(params.get("scope"))).toBe("LTL");
    expect(signalOf(params.get("signal"))?.key).toBe("podMissing");
  });

  it("takes anything unknown as no filter", () => {
    expect([scopeOf("ftl"), scopeOf(null), signalOf("toString"), signalOf(null)]).toEqual([null, null, null, null]);
  });
});

describe("the list tiles", () => {
  it("open a view the Consignments list knows, of the same scope, that another tab drops", () => {
    for (const tile of LIST_TILES) {
      expect(consignmentViewOf(tile.key), tile.key).toBe(tile.key);
      const params = new URLSearchParams(listHref(tile.key, "FTL").split("?")[1]);
      expect(params.get("scope")).toBe("FTL");
      for (const key of params.keys()) expect(TAB_OWN_PARAMS).toContain(key);
    }
    expect(listHref("onRoad", null)).toBe("/trucking?view=onRoad");
  });
});

describe("the To approve tile while the sanctions screening is not read", () => {
  it("shows the least there is, and never a 0", () => {
    const figure = (toApprove: number, screening: { customers: number; hauliers: number } | null) => signalFigure("toApprove", { signals: { toApprove } as Parameters<typeof signalFigure>[1]["signals"], screening, claimsKnown: true }).value;
    expect([figure(0, null), figure(3, null)]).toEqual(["–", "3+"]);
    expect([figure(0, { customers: 0, hauliers: 0 }), figure(3, { customers: 0, hauliers: 0 })]).toEqual(["0", "3"]);
  });
});

describe("the Failed or exception tile while the cargo claims are not read", () => {
  it("shows the least there is, and never a 0", () => {
    const figure = (exceptions: number, claimsKnown: boolean) =>
      signalFigure("exceptions", { signals: { exceptions } as Parameters<typeof signalFigure>[1]["signals"], screening: null, claimsKnown }).value;
    expect([figure(0, false), figure(3, false), figure(0, true)]).toEqual(["–", "3+", "0"]);
  });
});

describe("a card narrowed to a signal", () => {
  it("claims no more than it knows, and its dialog names the signal", () => {
    const card = cockpitCards("consignments", "Nothing urgent in Trucking.").urgent;
    expect(cardShown(card, "urgent", null)).toBe(card);
    expect(cardShown(card, "urgent", SIGNAL_FAMILIES[0]!)).toMatchObject({ empty: "No URGENT consignment with this signal.", dialog: "URGENT consignments · No trip or order to do" });
  });
});
