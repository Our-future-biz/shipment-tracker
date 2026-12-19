import { describe, expect, it } from "vitest";
import { cockpitCards } from "@/components/cockpit/CockpitCard";
import { consignmentViewOf } from "../../_lib/consignments";
import { TAB_OWN_PARAMS } from "../../_lib/tabs";
import { LIST_TILES, SIGNAL_FAMILIES, cardShown, customerOf, listHref, managersHref, personOf, scopeOf, signalFigure, signalOf } from "./cockpit";

describe("the address of Trucking → Managers", () => {
  it("keeps FTL / LTL and the signal, and reads back what it wrote", () => {
    expect(managersHref({ scope: null, signal: null })).toBe("/trucking/managers");
    const href = managersHref({ scope: "LTL", signal: "podMissing" });
    expect(href).toBe("/trucking/managers?scope=LTL&signal=podMissing");
    const params = new URLSearchParams(href.split("?")[1]);
    expect(scopeOf(params.get("scope"))).toBe("LTL");
    expect(signalOf(params.get("signal"))?.key).toBe("podMissing");
  });

  it("keeps the person the Cockpit is narrowed to, by e-mail", () => {
    const href = managersHref({ scope: null, signal: "late", person: "jana+cz@firma.cz" });
    const params = new URLSearchParams(href.split("?")[1]);
    expect([personOf(params.get("person")), signalOf(params.get("signal"))?.key]).toEqual(["jana+cz@firma.cz", "late"]);
    expect([personOf(null), personOf(" "), personOf("Jana@Firma.cz")]).toEqual([null, null, "jana@firma.cz"]);
  });

  it("keeps the customer, by id (Owl Council 4, K18)", () => {
    const params = new URLSearchParams(managersHref({ scope: "FTL", signal: null, person: "jana@firma.cz", customer: "c-1" }).split("?")[1]);
    expect([customerOf(params.get("customer")), personOf(params.get("person"))]).toEqual(["c-1", "jana@firma.cz"]);
    expect(customerOf(" ")).toBeNull();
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
    const figure = (toApprove: number, screening: { customers: number; hauliers: number } | null) => signalFigure("toApprove", { signals: { toApprove } as Parameters<typeof signalFigure>[1]["signals"], screening, claimsKnown: true, peopleKnown: true }).value;
    expect([figure(0, null), figure(3, null)]).toEqual(["–", "3+"]);
    expect([figure(0, { customers: 0, hauliers: 0 }), figure(3, { customers: 0, hauliers: 0 })]).toEqual(["0", "3"]);
  });
});

describe("the Failed or exception tile while the cargo claims are not read", () => {
  it("shows the least there is, and never a 0", () => {
    const figure = (exceptions: number, claimsKnown: boolean) =>
      signalFigure("exceptions", { signals: { exceptions } as Parameters<typeof signalFigure>[1]["signals"], screening: null, claimsKnown, peopleKnown: true }).value;
    expect([figure(0, false), figure(3, false), figure(0, true)]).toEqual(["–", "3+", "0"]);
  });
});

describe("a card narrowed to a signal", () => {
  it("claims no more than it knows, and its dialog names the signal", () => {
    const card = cockpitCards("consignments", "Nothing urgent in Trucking.").urgent;
    expect(cardShown(card, "urgent", null)).toBe(card);
    expect(cardShown(card, "urgent", SIGNAL_FAMILIES.find((f) => f.key === "noTruck")!)).toMatchObject({ empty: "No URGENT consignment with this signal.", dialog: "URGENT consignments · No trip or order to do" });
  });
});

describe("the cockpit narrowed to a person", () => {
  const card = cockpitCards("consignments", "Nothing urgent in Trucking.").urgent;
  it("says whose the empty card is", () => {
    expect(cardShown(card, "urgent", null, "consignment", "Jana Malá")).toMatchObject({ empty: "No URGENT consignment of Jana Malá.", dialog: "URGENT consignments · Jana Malá" });
    expect(cardShown(card, "urgent", null, "consignment", "Nobody").empty).toBe("No URGENT consignment of a job nobody handles.");
  });
  it("says which customer's it is too", () => {
    expect(cardShown(card, "urgent", null, "consignment", "Jana", "Alfa")).toMatchObject({ empty: "No URGENT consignment of Jana for Alfa.", dialog: "URGENT consignments · Jana · Alfa" });
    expect(cardShown(card, "urgent", null, "consignment", null, "Alfa").empty).toBe("No URGENT consignment for Alfa.");
  });
  it("has no figure for what nobody handles while the jobs' people are not read", () => {
    const signals = { nobody: 0 } as Parameters<typeof signalFigure>[1]["signals"];
    expect([false, true].map((peopleKnown) => signalFigure("nobody", { signals, screening: null, claimsKnown: true, peopleKnown }).value)).toEqual(["–", "0"]);
  });
});
