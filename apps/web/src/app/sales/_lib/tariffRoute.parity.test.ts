import { describe, expect, it } from "vitest";
import * as web from "./tariffAddress";
import { inputsKey, lineInputsNow, linesPricedForOther } from "./tariffRecheck";
import type { CostLine, SalesQuoteData } from "./types";
// The server's twins (quotes service), run here beside the web's: what a line was priced for is
// compared as text (CostLine.pricedHeld), so the page and the server's rule for sending must read an
// address, choose the containers and write the inputs the same way, or one marks a line the other passes.
import * as server from "../../../../../api/services/quotes/lib/tariffAddress";
import { cargoLinesOf, inputsKey as serverKey, inputsNow, legOf, linesPricedForOther as serverPricedForOther, tariffKindOf } from "../../../../../api/services/quotes/lib/tariffRoute";

const ADDRESSES = [
  undefined,
  "",
  "ACME, Street 1, 60200 Brno",
  "Hala 101 10, 602 00 Brno, Czech Republic",
  "10115 Berlin, Germany",
  "10115 Berlin Germany",
  "SK-811 01 Bratislava",
  "D-10115 Berlin",
  "Hala D 101 15",
  "Hlavná 1, 811 01 Bratislava, Slovensko",
  "Kärntner Straße 1\n1010 Wien\nÖsterreich",
  "Nádražní 5, 25261 Dobrovíz, Č.R.",
  "10115 Berlin, Germany, gate 4",
  "Tokyo, Japan",
];
const PLACES = [undefined, "", "Brno (CZBRQ)", "Hamburg CTA (DEHAMCTA)", "Praha Uhrineves, Praha 10 (CZ-IT326)", "Riem, München (DE-IT116)", "Brno"];

describe("an address and a place read by the page and by the server", () => {
  it("give the same postcode, country and town", () => {
    for (const a of ADDRESSES) {
      expect([a, server.addressPostcodeDigits(a), server.addressCountry(a)]).toEqual([a, web.addressPostcodeDigits(a), web.addressCountry(a)]);
    }
    for (const p of PLACES) expect([p, server.placeCountry(p), server.placeTown(p)]).toEqual([p, web.placeCountry(p), web.placeTown(p)]);
  });
});

const HC = { id: "a", type: "40' HC", qty: "2", weight: "12000" };
const DC = { id: "b", type: "20' GP", qty: 1, weight: 9000.5 };
const base = { direction: "Import", pol: "Shanghai (CNSHA)", pod: "Hamburg (DEHAM)", origin: "Praha (CZPRG)", destination: "Brno (CZBRQ)", pickup: "252 61 Dobrovíz", delivery: "ACME, Street 1, 602 00 Brno" };
const lines = [
  { type: "Ocean freight", tariffRef: "ocean:v1:r1", basis: "container", containerType: "40' HC" },
  { type: "BAF", tariffRef: "ocean:v1:r1", basis: "lumpsum" },
  { type: "Ocean freight", tariffRef: "ocean:v2:r1", basis: "container", containerType: "20' DC", pickId: "x" },
  { type: "Rail", tariffRef: "rail:v1:r1", basis: "container", containerLines: ["b"] },
  { type: "Rail", tariffRef: "rail:v2:r1", basis: "lumpsum" },
  { type: "Delivery", tariffRef: "collection:v1", description: "Delivery A → B" },
  { type: "Delivery", tariffRef: "collection:v1", description: "Collection B → A" },
  { type: "Delivery", tariffRef: "collection:v1", description: "typed" },
] as unknown as CostLine[];
const QUOTES = [
  { ...base, serviceType: "Sea FCL", containers: [HC, DC] },
  { ...base, serviceType: "Sea FCL", direction: "Export", dangerous: true, containers: [HC, { ...DC, qty: 0 }, { type: "", qty: 1 }] },
  { ...base, serviceType: "Sea FCL", direction: undefined, pod: "Newark (USEWR)", destination: "Praha Uhrineves, Praha 10 (CZ-IT326)", delivery: "", containers: [] },
  { ...base, serviceType: "Sea LCL", packages: [{ qty: 2, length: 120, width: 80, height: 100.5, weight: 250.256 }], containers: [HC] },
  { ...base, serviceType: "Sea LCL", weight: "500.126", cbm: "2.12345", destination: "", delivery: "811 01 Bratislava" },
  { ...base, serviceType: "Air", direction: "Export", pickup: "10115 Berlin, Germany", weight: 100 },
  { serviceType: "Road" },
].map((q) => ({ ...q, buyingLines: lines })) as unknown as SalesQuoteData[];

describe("what a line's tariff is asked for now, on the page and on the server", () => {
  it("is the same text for every kind, route and choice of containers", () => {
    for (const quote of QUOTES) {
      const data = quote as unknown as Record<string, unknown>;
      for (const line of lines) {
        const kind = tariffKindOf(line.tariffRef!)!;
        const pick = lines.filter((l) => l.tariffRef === line.tariffRef && l.pickId === line.pickId) as unknown as Record<string, unknown>[];
        const twin = inputsNow(kind, data, { only: kind === "collection" ? null : cargoLinesOf(data, pick), leg: legOf(line as unknown as Record<string, unknown>, data) });
        expect(serverKey(twin), `${quote.serviceType} ${line.tariffRef}`).toBe(inputsKey(lineInputsNow(line, quote)!));
      }
    }
  });

  it("marks the same lines", () => {
    const priced = QUOTES.map((q) => ({ ...q, buyingLines: lines.map((l) => ({ ...l, pricedInputs: lineInputsNow(l, QUOTES[0]!)! })) }));
    for (const quote of priced) {
      const marked = serverPricedForOther(quote as unknown as Record<string, unknown>);
      expect(marked).toEqual(linesPricedForOther(quote).map((i) => quote.buyingLines[i]));
    }
    expect(linesPricedForOther(priced[0]!)).toEqual([]);
  });
});
