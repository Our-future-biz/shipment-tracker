import { describe, expect, it } from "vitest";
import { addressCountry, addressPostcodeDigits, placeTown } from "../lib/tariffAddress";
import { inputsKey, inputsNow, linesPricedForOther, offersRequestOf } from "../lib/tariffRoute";
import { tariffRecheckGateMessage } from "../utils/tariffDirection.utils";

// What a line was priced for against what the quote asks now (decision 4 of the system-30 mock test
// run). pricedHeld is compared as text, so the keys here are written out: the web builds the same ones
// (web sales/_lib/tariffRoute.parity.test.ts runs both sides on the same quotes).

const fcl = {
  serviceType: "Sea FCL",
  direction: "Import",
  pol: "Shanghai (CNSHA)",
  pod: "Hamburg (DEHAM)",
  destination: "Brno (CZBRQ)",
  delivery: "ACME, Street 1, 602 00 Brno",
  dangerous: false,
  containers: [{ type: "40' HC", qty: 2, weight: 12000 }, { type: "20' GP", qty: 1, weight: 9000.5 }],
};
const lcl = { serviceType: "Sea LCL", direction: "Import", destination: "Brno (CZBRQ)", delivery: "ACME, Street 1, 602 00 Brno", packages: [{ qty: 2, length: 120, width: 80, height: 100, weight: 250.256 }] };

const RAIL_KEY = `{"boxes":"1x20' DC@9000.5, 2x40' HC@12000","country":"CZ","place":"60200","port":"DEHAM"}`;
const OCEAN_KEY = `{"boxes":"1x20' DC, 2x40' HC","dangerous":"false","pod":"DEHAM","pol":"CNSHA"}`;
const COLLECTION_KEY = '{"cbm":"1.92","country":"CZ","longest":"120","mode":"sea_lcl","postcode":"60200","weight":"500.51"}';

describe("what the quote asks the tariffs for, as one text", () => {
  it("is this for rail, ocean and collections", () => {
    expect(inputsKey(inputsNow("rail", fcl))).toBe(RAIL_KEY);
    expect(inputsKey(inputsNow("ocean", fcl))).toBe(OCEAN_KEY);
    expect(inputsKey(inputsNow("collection", lcl))).toBe(COLLECTION_KEY);
  });

  it("is an empty route's once the quote's mode has no such tariff", () => {
    expect(inputsNow("ocean", { ...fcl, serviceType: "Sea LCL" }).boxes).toBe("");
    expect(inputsNow("collection", { ...lcl, serviceType: "Sea FCL" }).mode).toBe("");
  });
});

describe("a buying line priced for other details", () => {
  const line = (tariffRef: string, key: string, over: object = {}) => ({ type: "Freight", tariffRef, pricedInputs: JSON.parse(key) as Record<string, string>, ...over });
  const box = { basis: "container" };
  const marked = (data: Record<string, unknown>, ...buyingLines: object[]) => linesPricedForOther({ ...data, buyingLines }).length;

  it("holds the quote until it is picked again or said to hold", () => {
    const ocean = line("ocean:v1:r1", OCEAN_KEY, box);
    expect(tariffRecheckGateMessage({ ...fcl, buyingLines: [ocean] })).toBeNull();
    const moved = { ...fcl, pod: "Bremerhaven (DEBRV)" };
    expect(tariffRecheckGateMessage({ ...moved, buyingLines: [ocean] })).toBe(
      "A buying line's tariff price was picked for other details of the quote - pick the tariff again in Pricing, or confirm that the rates still hold, before the quote goes out",
    );
    const held = { ...ocean, pricedHeld: OCEAN_KEY.replace("DEHAM", "DEBRV") };
    expect(tariffRecheckGateMessage({ ...moved, buyingLines: [held] })).toBeNull();
    // Held for that change only.
    expect(marked({ ...moved, dangerous: true }, held)).toBe(1);
  });

  it("is one whose port, address, weight, volume, dangerous goods or containers changed", () => {
    expect(marked({ ...fcl, dangerous: true }, line("ocean:v1:r1", OCEAN_KEY, box))).toBe(1);
    expect(marked({ ...fcl, delivery: "10115 Berlin, Germany" }, line("rail:v1:r1", RAIL_KEY, box))).toBe(1);
    expect(marked({ ...fcl, containers: [fcl.containers[0]] }, line("rail:v1:r1", RAIL_KEY, box))).toBe(1);
    expect(marked(lcl, line("collection:v1", COLLECTION_KEY))).toBe(0);
    expect(marked({ ...lcl, packages: [{ ...lcl.packages[0], height: 110 }] }, line("collection:v1", COLLECTION_KEY))).toBe(1);
  });

  it("is not one from before its details were kept, nor a typed one", () => {
    expect(marked({ ...fcl, dangerous: true }, { tariffRef: "ocean:v1:r1", basis: "container" }, { type: "Handling" })).toBe(0);
  });

  it("is compared for the containers of its own pick", () => {
    const priced = (type: string, qty: number) => line("ocean:v1:r1", JSON.stringify({ ...JSON.parse(OCEAN_KEY), boxes: `${qty}x${type}` }), { ...box, containerType: type });
    const other = { ...priced("20' DC", 1), tariffRef: "ocean:v2:r1" };
    // One tariff for each type: neither is asked for the other's boxes.
    expect(marked(fcl, priced("40' HC", 2), other)).toBe(0);
    // A type nobody prices belongs to the pick.
    expect(marked(fcl, priced("40' HC", 2))).toBe(1);
    // Named container lines are the pick's own.
    const named = { ...fcl, containers: [{ ...fcl.containers[0], id: "a" }, { ...fcl.containers[1], id: "b" }] };
    expect(marked(named, { ...priced("40' HC", 2), containerLines: ["a"] })).toBe(0);
  });

  it("is compared for the leg it is, on a quote with both", () => {
    const both = { ...lcl, direction: "Export", pickup: "252 61 Dobrovíz", origin: "Praha (CZPRG)" };
    expect(marked(both, line("collection:v1", COLLECTION_KEY, { description: "Delivery Dobrovíz → Brno" }))).toBe(0);
    expect(marked(both, line("collection:v1", COLLECTION_KEY))).toBe(1);
  });
});

describe("the country and place asked for (faults 9, 45, 25)", () => {
  it("are those of the customer's address", () => {
    expect(offersRequestOf("collection", { ...lcl, delivery: "10115 Berlin, Germany" }, "2026-11-09")).toMatchObject({ collection: { customerPostcode: "10115", customerCountry: "DE", leg: "delivery" } });
    expect(offersRequestOf("rail", { ...fcl, destination: "", delivery: "Hlavná 1, 811 01 Bratislava, Slovensko" }, "2026-11-09")).toMatchObject({ rail: { place: "81101", country: "SK" } });
    expect(offersRequestOf("rail", { ...fcl, destination: "", delivery: "811 01 Bratislava" }, "2026-11-09")).toMatchObject({ rail: { country: "SK" } });
    // Not said: the tariffs go by the postcode.
    expect(offersRequestOf("collection", { ...lcl, destination: "", delivery: "602 00 Brno" }, "2026-11-09")!.collection).not.toHaveProperty("customerCountry");
  });

  it("read the postcode before the town, and the town of an inland terminal", () => {
    expect(addressPostcodeDigits("Hala 101 10, 60200 Brno")).toBe("60200");
    expect(addressCountry("SK-811 01 Bratislava")).toBe("SK");
    expect(placeTown("Praha Uhrineves, Praha 10 (CZ-IT326)")).toBe("Praha");
  });
});
