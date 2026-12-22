import { describe, expect, it } from "vitest";
import {
  bulkValidityText,
  bulkValidityWarnings,
  cargoWeightKey,
  earliestTariffValidity,
  endsBeforeQuote,
  legsForOtherDirection,
  linesForOtherDirection,
  linesToRecheck,
  noValidityWarning,
  otherDirectionBlock,
  rechecked,
  stampDirection,
  stampPricedFor,
  tariffValidityWarning,
  withPricedForNow,
} from "./tariffRecheck";
import type { CostLine, SalesQuoteData } from "./types";

const rail: CostLine = { type: "Inland container haulage", chargeCode: "inland_haulage", description: "Rail Ostrava → Bremerhaven", currency: "EUR", amount: 1073, tariffRef: "rail:v1:r1", pairId: "r" };
const ocean: CostLine = { type: "Ocean freight", chargeCode: "ocean_freight", description: "Ocean freight", currency: "USD", amount: 900, tariffRef: "ocean:v1:o1", pairId: "o" };
const typed: CostLine = { type: "Other", description: "Typed", currency: "EUR", amount: 50 };

const fcl = (weight: number): SalesQuoteData => ({
  serviceType: "Sea FCL",
  containers: [
    { qty: 1, type: "40' HC", weight },
    { qty: 1, type: "20' DC", weight: 8000 },
  ],
});

describe("a rate to recheck", () => {
  it("is keyed by each container type's cargo weight on a full-container quote, by the gross weight otherwise", () => {
    expect(cargoWeightKey(fcl(20000))).toBe("20' DC 8000 kg, 40' HC 20000 kg");
    expect(cargoWeightKey({ serviceType: "Sea LCL", packages: [{ qty: 2, type: "Pallets", weight: 300 }] })).toBe("600 kg");
  });

  it("is a rail or collections line priced for another cargo weight than Cargo details has now", () => {
    const priced = stampPricedFor([rail, ocean, typed], [0, 1, 2], fcl(20000));
    // Only tariffs that price by weight remember it.
    expect(priced.map((l) => l.pricedFor)).toEqual(["20' DC 8000 kg, 40' HC 20000 kg", undefined, undefined]);
    expect(linesToRecheck({ ...fcl(20000), buyingLines: priced })).toEqual([]);
    expect(linesToRecheck({ ...fcl(24000), buyingLines: priced })).toEqual([0]);
  });

  it("is checked once its rate is changed by hand, not by another edit", () => {
    const priced = stampPricedFor([rail, typed], [0], fcl(20000));
    const now = fcl(24000);
    expect(rechecked(priced, priced.map((l, i) => (i === 1 ? { ...l, description: "x" } : l)), now)).toBeNull();
    const after = rechecked(priced, priced.map((l, i) => (i === 0 ? { ...l, amount: 1200 } : l)), now)!;
    expect(linesToRecheck({ ...now, buyingLines: after })).toEqual([]);
  });

  it("is never a line priced before the weight was remembered - until the quote is opened, which takes it as priced for today's weight", () => {
    expect(linesToRecheck({ ...fcl(24000), buyingLines: [rail] })).toEqual([]);
    const opened = withPricedForNow({ ...fcl(20000), buyingLines: [rail, ocean] }, {});
    expect(opened.buyingLines!.map((l) => l.pricedFor)).toEqual(["20' DC 8000 kg, 40' HC 20000 kg", undefined]);
    expect(linesToRecheck({ ...fcl(24000), buyingLines: opened.buyingLines })).toEqual([0]);
    expect(withPricedForNow({ ...fcl(20000), buyingLines: opened.buyingLines }, {})).toEqual({});
  });
});

describe("a rate priced in another Trade Direction", () => {
  const exportQuote: SalesQuoteData = { ...fcl(20000), direction: "Export" };
  it("is remembered for rail and ocean lines, in the quote's Trade Direction", () => {
    expect(stampDirection([rail, ocean, typed], [0, 1, 2], exportQuote).map((l) => l.pricedDirection)).toEqual(["export", "export", undefined]);
    // Without a Trade Direction nothing is priced from a tariff, so nothing is remembered.
    expect(stampDirection([rail], [0], fcl(20000))[0]?.pricedDirection).toBeUndefined();
  });

  it("is marked, and holds the quote, once the Trade Direction changes", () => {
    const buyingLines = stampDirection([rail, ocean, typed], [0, 1], exportQuote);
    expect(linesForOtherDirection({ ...exportQuote, buyingLines })).toEqual([]);
    expect(otherDirectionBlock({ ...exportQuote, buyingLines })).toBeNull();
    const nowImport = { ...exportQuote, direction: "Import", buyingLines };
    expect(linesForOtherDirection(nowImport)).toEqual([0, 1]);
    expect(otherDirectionBlock(nowImport)).toBe(
      "2 buying lines were priced from an export tariff, and the quote is now an import — pick the tariff again under Tariffs available, or remove the lines",
    );
    // A line priced before the direction was remembered is not known.
    expect(linesForOtherDirection({ ...nowImport, buyingLines: [rail] })).toEqual([]);
  });

  it("marks a delivery left on what is now an export, without holding the quote (SA30-1949)", () => {
    const delivery: CostLine = { type: "Inland collection / delivery", description: "Delivery Dobrovíz → Brno", currency: "CZK", amount: 2100, tariffRef: "collection:v1" };
    const lcl: SalesQuoteData = { serviceType: "Sea LCL", direction: "Import", weight: 500 };
    const buyingLines = stampDirection([delivery, typed], [0, 1], lcl);
    expect(legsForOtherDirection({ ...lcl, buyingLines })).toEqual([]);
    const nowExport = { ...lcl, direction: "Export", buyingLines };
    expect(legsForOtherDirection(nowExport)).toEqual([0]);
    expect(otherDirectionBlock(nowExport)).toBeNull();
    // Without a Trade Direction the drawer prices a delivery, as on an import.
    expect(legsForOtherDirection({ ...nowExport, direction: undefined })).toEqual([]);
    // A line from before the direction was remembered is taken as the quote's as the quote opens.
    const opened = withPricedForNow({ ...lcl, buyingLines: [delivery] }, {});
    expect(legsForOtherDirection({ ...lcl, ...opened, direction: "Export" })).toEqual([0]);
  });

  it("knows a leg from before its direction was remembered by its description, changed before that too", () => {
    const leg = (description: string): CostLine => ({ type: "Inland collection / delivery", description, currency: "CZK", amount: 2100, tariffRef: "collection:v1" });
    const openedOn = (direction: string, description: string) => {
      const data: SalesQuoteData = { serviceType: "Sea LCL", direction, weight: 500, buyingLines: [leg(description)] };
      return legsForOtherDirection({ ...data, ...withPricedForNow(data, {}) });
    };
    expect(openedOn("Export", "Delivery Dobrovíz → Brno · 206 km")).toEqual([0]);
    expect(openedOn("Import", "Collection Brno → Dobrovíz · 206 km")).toEqual([0]);
    expect(openedOn("Import", "Delivery Dobrovíz → Brno · 206 km")).toEqual([]);
    expect(openedOn("Export", "Our own words")).toEqual([]);
  });
});

describe("a quote valid longer than its tariffs (Q12)", () => {
  const lines = [
    { ...ocean, supplier: "Maersk", tariffValidTo: "2026-11-30" },
    { ...rail, supplier: "Metrans", tariffValidTo: "2026-12-31" },
    // A typed line keeps no tariff's day, and one that lost its tariff is no longer priced from it.
    { ...typed, tariffValidTo: "2026-10-01" },
  ];

  it("is warned of by the earliest tariff, with its supplier", () => {
    expect(earliestTariffValidity({ buyingLines: lines })).toEqual({ validTo: "2026-11-30", supplier: "Maersk", kind: "ocean" });
    expect(tariffValidityWarning({ buyingLines: lines }, "2026-12-15")).toBe(
      "The quote is valid until 15.12.2026, but the Maersk ocean tariff its buying was priced from is valid only until 30.11.2026",
    );
  });

  it("is not warned of up to that day, without a Valid until, or for lines priced before the day was kept", () => {
    expect(tariffValidityWarning({ buyingLines: lines }, "2026-11-30")).toBeNull();
    expect(tariffValidityWarning({ buyingLines: lines }, null)).toBeNull();
    expect(tariffValidityWarning({ buyingLines: [ocean, rail] }, "2027-06-30")).toBeNull();
  });

  it("is warned of when the quote goes out with no Valid until at all, as Mark as sent sends it", () => {
    expect(noValidityWarning({ buyingLines: lines })).toBe("The quote has no Valid until, but the Maersk ocean tariff its buying was priced from is valid only until 30.11.2026");
    expect(noValidityWarning({ buyingLines: [ocean, rail, typed] })).toBeNull();
  });

  it("names the ticked quotes of a bulk move to Ready to Send or Quoted that outlast their tariff (mock council M4)", () => {
    const quotes = [
      { quoteNumber: "Q1", status: "draft", validUntil: "2026-12-15", data: { buyingLines: lines } },
      { quoteNumber: "Q2", status: "draft", validUntil: "2026-11-30", data: { buyingLines: lines } },
      // No Valid until: to Quoted it goes with the date chosen in the confirmation (it used to go with none, SA30-3151); Ready to Send asks for none.
      { quoteNumber: "Q3", status: "ready_to_send", validUntil: null, data: { buyingLines: lines } },
      { quoteNumber: "Q4", status: "won", validUntil: "2026-12-15", data: { buyingLines: lines } },
      { quoteNumber: "Q5", status: "draft", validUntil: "2027-01-31", data: { buyingLines: [ocean, typed] } },
    ];
    const chosen = { validUntil: "2026-12-10", today: "2026-11-25" };
    expect(bulkValidityWarnings("quoted", quotes, chosen)).toEqual(["Q1", "Q3"]);
    expect(bulkValidityWarnings("quoted", quotes, { ...chosen, validUntil: "2026-11-30" })).toEqual(["Q1"]);
    expect(bulkValidityWarnings("ready_to_send", quotes, chosen)).toEqual(["Q1"]);
    expect(bulkValidityWarnings("lost", quotes, chosen)).toEqual([]);
    expect(bulkValidityText(["Q1", "Q3"])).toBe(
      "Valid longer than a tariff their buying was priced from: Q1, Q3. Open the quote to set an earlier Valid until or pick a tariff valid longer. They can still be sent.",
    );
    expect(bulkValidityText([])).toBeNull();
  });

  it("marks an offer in Tariffs available that ends before the quote's Valid until", () => {
    expect(endsBeforeQuote("2026-11-30", "2026-12-15")).toBe(true);
    expect(endsBeforeQuote("2026-12-15", "2026-12-15")).toBe(false);
    expect(endsBeforeQuote("2026-11-30", "2026-12-15T00:00:00.000Z")).toBe(true);
    // An open tariff, or a quote with no Valid until yet: nothing to mark.
    expect(endsBeforeQuote(null, "2026-12-15")).toBe(false);
    expect(endsBeforeQuote("2026-11-30", null)).toBe(false);
  });
});
