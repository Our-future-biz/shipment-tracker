import { describe, expect, it } from "vitest";
import {
  bulkValidityText,
  bulkValidityWarnings,
  cargoWeightKey,
  earliestTariffValidity,
  endsBeforeQuote,
  inputsKey,
  legOfLine,
  legsForOtherDirection,
  lineInputsNow,
  linesForOtherDirection,
  linesPricedForOther,
  linesToRecheck,
  namesOldPlace,
  noValidityWarning,
  otherDirectionBlock,
  recheckReasons,
  stampDirection,
  stampPricedFor,
  tariffInputsOf,
  tariffRecheckBlock,
  tariffValidityWarning,
  withHandPrices,
  withPricedForNow,
  withRatesHeld,
  withTypedPlaceHeld,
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
    const other = withHandPrices(priced, priced.map((l, i) => (i === 1 ? { ...l, description: "x" } : l)), now);
    expect(linesToRecheck({ ...now, buyingLines: other })).toEqual([0]);
    expect(other.some((l) => l.priceByHand)).toBe(false);
    const after = withHandPrices(priced, priced.map((l, i) => (i === 0 ? { ...l, amount: 1200 } : l)), now);
    expect(linesToRecheck({ ...now, buyingLines: after })).toEqual([]);
    expect(after[0]!.priceByHand).toBe(true);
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

describe("a rate priced for other details than the quote has (owner's decision 4)", () => {
  const fclQuote: SalesQuoteData = {
    serviceType: "Sea FCL",
    direction: "Export",
    pol: "Hamburg, Germany (DEHAM)",
    pod: "Auckland, New Zealand (NZAKL)",
    pickup: "Vídeňská 1, 602 00 Brno",
    containers: [{ id: "a", qty: 2, type: "40' HC", weight: 12000 }],
  };
  // A quote with this line picked for all it asks at that time.
  const pricedFor = (data: SalesQuoteData, line: CostLine): SalesQuoteData => ({ ...data, buyingLines: [{ ...line, pricedInputs: lineInputsNow(line, data)! }] });
  const freight: CostLine = { ...ocean, basis: "container", containerType: "40' HC", pickId: "k1" };

  it("is an ocean rate once a port, the dangerous goods or the containers change", () => {
    const quote = pricedFor(fclQuote, freight);
    expect(linesPricedForOther(quote)).toEqual([]);
    expect(tariffRecheckBlock(quote)).toBeNull();
    expect(linesPricedForOther({ ...quote, pod: "Tauranga, New Zealand (NZTRG)" })).toEqual([0]);
    expect(linesPricedForOther({ ...quote, dangerous: true })).toEqual([0]);
    expect(linesPricedForOther({ ...quote, containers: [{ id: "a", qty: 5, type: "40' HC", weight: 12000 }] })).toEqual([0]);
    // Its tariff does not price by weight.
    expect(linesPricedForOther({ ...quote, containers: [{ id: "a", qty: 2, type: "40' HC", weight: 9000 }] })).toEqual([]);
    expect(tariffRecheckBlock({ ...quote, dangerous: true })).toBe(
      "A buying line's tariff price was picked for other details of the quote - pick the tariff again in Pricing, or confirm that the rates still hold, before the quote goes out",
    );
  });

  it("is a rail rate once its address, port or cargo weight changes", () => {
    const quote = pricedFor(fclQuote, { ...rail, basis: "container", containerType: "40' HC" });
    expect(linesPricedForOther(quote)).toEqual([]);
    expect(linesPricedForOther({ ...quote, pickup: "Nádražní 1, 702 00 Ostrava" })).toEqual([0]);
    expect(linesPricedForOther({ ...quote, pol: "Bremerhaven, Germany (DEBRV)" })).toEqual([0]);
    expect(linesPricedForOther({ ...quote, containers: [{ id: "a", qty: 2, type: "40' HC", weight: 20000 }] })).toEqual([0]);
  });

  it("is a collections rate once the volume changes, by the address of its own leg", () => {
    const lcl: SalesQuoteData = { serviceType: "Sea LCL", direction: "Export", pickup: "602 00 Brno", delivery: "702 00 Ostrava", packages: [{ qty: 1, type: "Pallets", length: 120, width: 80, height: 25, weight: 300 }] };
    const delivery: CostLine = { type: "Delivery", description: "Delivery 252 61 → 702 00", currency: "CZK", amount: 459, tariffRef: "collection:v1" };
    const quote = pricedFor(lcl, delivery);
    expect(linesPricedForOther(quote)).toEqual([]);
    expect(linesPricedForOther({ ...quote, pickup: "110 00 Praha" })).toEqual([]);
    expect(linesPricedForOther({ ...quote, delivery: "110 00 Praha" })).toEqual([0]);
    expect(linesPricedForOther({ ...quote, packages: [{ ...lcl.packages![0]!, height: 100 }] })).toEqual([0]);
  });

  it("is priced for its own containers when another line prices the rest", () => {
    const containers = [{ id: "a", qty: 2, type: "40' HC" }, { id: "b", qty: 1, type: "40' HC" }];
    const one: CostLine = { ...freight, containerLines: ["a"] };
    const two: CostLine = { ...freight, tariffRef: "ocean:v2:o2", pickId: "k2", containerLines: ["b"] };
    const base = { ...fclQuote, containers, buyingLines: [one, two] };
    const quote = { ...base, buyingLines: [one, two].map((l) => ({ ...l, pricedInputs: lineInputsNow(l, base)! })) };
    expect(quote.buyingLines.map((l) => l.pricedInputs.boxes)).toEqual(["2x40' HC", "1x40' HC"]);
    expect(linesPricedForOther({ ...quote, containers: [containers[0]!, { ...containers[1]!, qty: 3 }] })).toEqual([1]);
  });

  it("holds once the user says so, for what the quote asks then", () => {
    const quote = pricedFor(fclQuote, freight);
    const moved = { ...quote, pod: "Tauranga, New Zealand (NZTRG)" };
    const held = { ...moved, buyingLines: withRatesHeld(moved.buyingLines!, [0], moved) };
    expect(held.buyingLines[0]!.pricedHeld).toBe(inputsKey(lineInputsNow(freight, moved)!));
    expect(linesPricedForOther(held)).toEqual([]);
    expect(linesPricedForOther({ ...held, dangerous: true })).toEqual([0]);
    // Back to what it was priced for, it is right again.
    expect(linesPricedForOther({ ...held, pod: quote.pod })).toEqual([]);
  });

  describe("with a place typed under Tariffs available", () => {
    const pickFor = (data: SalesQuoteData, line: CostLine, typed: Record<string, string>) =>
      withTypedPlaceHeld({ lines: [{ ...line, pricedInputs: { ...lineInputsNow(line, data)!, ...typed } }], removed: [], at: 0, count: 1 }, data).lines;
    const lcl: SalesQuoteData = { serviceType: "Sea LCL", direction: "Import", destination: "Brno (CZBRQ)", packages: [{ qty: 1, type: "Pallets", length: 120, width: 80, height: 25, weight: 300 }] };
    const delivery: CostLine = { type: "Delivery", description: "Delivery 252 61 → 602 00", currency: "CZK", amount: 459, tariffRef: "collection:v1" };
    const train: CostLine = { ...rail, basis: "container", containerType: "40' HC" };

    it("is not marked while the quote has no postcode of its own", () => {
      const quote = { ...lcl, buyingLines: pickFor(lcl, delivery, { postcode: "60200", country: "CZ" }) };
      expect(linesPricedForOther(quote)).toEqual([]);
      expect(tariffRecheckBlock(quote)).toBeNull();
      expect(linesPricedForOther({ ...quote, delivery: "Vídeňská 1, 602 00 Brno" })).toEqual([]);
      expect(linesPricedForOther({ ...quote, delivery: "Nádražní 1, 702 00 Ostrava" })).toEqual([0]);
      const byName = { ...fclQuote, pickup: "", origin: "Brno (CZBRQ)" };
      expect(linesPricedForOther({ ...byName, buyingLines: pickFor(byName, train, { place: "60200" }) })).toEqual([]);
    });

    it("is marked where the quote says another place, or anything else differs", () => {
      const elsewhere = { ...lcl, delivery: "Nádražní 1, 702 00 Ostrava" };
      expect(linesPricedForOther({ ...elsewhere, buyingLines: pickFor(elsewhere, delivery, { postcode: "60200" }) })).toEqual([0]);
      expect(linesPricedForOther({ ...lcl, buyingLines: pickFor(lcl, delivery, { postcode: "60200", weight: "999" }) })).toEqual([0]);
      const byName = { ...fclQuote, pickup: "", origin: "Brno (CZBRQ)" };
      expect(linesPricedForOther({ ...byName, buyingLines: pickFor(byName, train, { place: "Ostrava" }) })).toEqual([0]);
    });
  });

  it("knows a collections line's leg by its description, also after a space", () => {
    expect(legOfLine({ ...rail, description: " Delivery 252 61 → 602 00" })).toBe("delivery");
  });

  it("names the old place once kept for another one, not for another weight", () => {
    const quote = pricedFor(fclQuote, { ...rail, basis: "container", containerType: "40' HC" });
    expect(namesOldPlace({ ...quote, pickup: "Nádražní 1, 702 00 Ostrava" }, [0])).toBe(true);
    expect(namesOldPlace({ ...quote, containers: [{ id: "a", qty: 2, type: "40' HC", weight: 20000 }] }, [0])).toBe(false);
  });

  it("is checked by a rate typed over it, not by another currency", () => {
    const quote = { ...pricedFor(fclQuote, freight), dangerous: true };
    const typedOver = (patch: Partial<CostLine>) => withHandPrices(quote.buyingLines!, [{ ...quote.buyingLines![0]!, ...patch }], quote);
    expect(linesPricedForOther({ ...quote, buyingLines: typedOver({ unitPrice: 950, amount: 1900 }) })).toEqual([]);
    expect(typedOver({ currency: "EUR" })[0]!.priceByHand).toBe(true);
    expect(linesPricedForOther({ ...quote, buyingLines: typedOver({ currency: "EUR" }) })).toEqual([0]);
  });

  it("says what changed, a container type without a word of weight (201)", () => {
    const quote = pricedFor(fclQuote, { ...rail, basis: "container", containerType: "40' HC" });
    expect(recheckReasons({ ...quote, containers: [{ id: "a", qty: 2, type: "40' DC", weight: 12000 }] }, [0])).toEqual(["Containers: priced for 2 × 40' HC with 12000 kg, now 2 × 40' DC with 12000 kg"]);
    const sea = pricedFor(fclQuote, freight);
    expect(recheckReasons({ ...sea, pod: "Tauranga, New Zealand (NZTRG)" }, [0])).toEqual(["Port of Discharge: priced for NZAKL, now NZTRG"]);
  });

  it("is not known for a line from before its details were kept", () => {
    expect(linesPricedForOther({ ...fclQuote, dangerous: true, buyingLines: [freight] })).toEqual([]);
  });

  it("has inputs only where the quote's mode has such a tariff", () => {
    expect(tariffInputsOf("ocean", fclQuote)).toMatchObject({ pol: "DEHAM", pod: "NZAKL", boxes: "2x40' HC" });
    expect(tariffInputsOf("collection", fclQuote)).toBeNull();
    expect(tariffInputsOf("rail", { serviceType: "Sea LCL" })).toBeNull();
    expect(inputsKey({ b: "2", a: "1" })).toBe(inputsKey({ a: "1", b: "2" }));
  });
});
