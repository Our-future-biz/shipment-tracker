import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { rankOffers } from "../../../_lib/tariffQuote";
import { TariffDirectionField } from "./TariffDrawerField";
import { rankColumn } from "./tariffOfferColumns";

interface Offer {
  total: number | null;
}

// The rank shown on an offer of `ranked`, as the table draws it among the offers shown.
const rankOf = (ranked: Offer[], offer: Offer, at: number) =>
  renderToStaticMarkup(createElement("div", null, rankColumn<Offer>(ranked, (o) => o.total).render!(undefined, offer, at) as ReactElement));

describe("rankColumn", () => {
  const ranked = rankOffers<Offer>([{ total: null }, { total: 3700 }, { total: 3600 }], (o) => o.total);

  it("marks the cheapest of all offers, also when the first one shown is another", () => {
    expect(rankOf(ranked, ranked[0]!, 0)).toContain("Cheapest");
    expect(rankOf(ranked, ranked[1]!, 0)).toContain("2.");
    expect(rankOf(ranked, ranked[1]!, 0)).not.toContain("Cheapest");
  });

  it("marks none without a rate to the quote's currency, the only offer included", () => {
    const only = [{ total: null }];
    expect(rankOf(only, only[0]!, 0)).not.toContain("Cheapest");
  });
});

describe("TariffDirectionField", () => {
  const selected = (chosen: boolean) => renderToStaticMarkup(createElement(TariffDirectionField, { direction: "import", chosen })).includes("checked=\"\"");

  it("shows no direction as chosen while the quote has none", () => {
    expect(selected(true)).toBe(true);
    expect(selected(false)).toBe(false);
  });
});
