import { describe, expect, it } from "vitest";
import { CONTAINER_TYPES } from "@/lib/cargo";
// The server's twin; it imports only the container names, so it runs here beside this one.
import { containerGateMessage } from "../../../../../api/services/quotes/utils/containerGate.utils";
import { containerSendBlock } from "./containerGate";
import type { SalesQuoteData } from "./types";

const fcl = (type: string, weight?: number, more: Partial<SalesQuoteData> = {}) => ({ serviceType: "Sea FCL", containers: [{ type, qty: 1, weight }], ...more }) as SalesQuoteData;

describe("containerSendBlock", () => {
  it("holds a box too heavy for its type, and a reefer without its set-point (SA30-1187, SA30-1201)", () => {
    expect(containerSendBlock(fcl("40' HC", 30000))).toMatch(/^30,000 kg is too heavy for a 40' HC, which takes at most 28,400 kg/);
    expect(containerSendBlock(fcl("40' HRF", 20000))).toBe("Enter the reefer set-point temperature in Cargo details before the quote goes out");
    expect(containerSendBlock(fcl("40' HC", 28400))).toBeNull();
  });

  it("holds a charge priced for containers since taken off the quote, as the server does", () => {
    const freight = (over = {}) => ({ type: "Ocean freight", currency: "USD", amount: 0, basis: "container", containerType: "40' HC", containerLines: ["a"], unitPrice: 2000, ...over });
    const quote = (id: string | undefined, over = {}, more = {}) =>
      ({ serviceType: "Sea FCL", containers: [{ type: "40' HC", qty: 1, id, ...more }], buyingLines: [freight(over)] }) as unknown as SalesQuoteData;
    const held = "Ocean freight is priced for 40' HC containers the quote no longer has — remove the line or pick its tariff again in Pricing before the quote goes out";
    const cases: [SalesQuoteData, string | null][] = [
      [quote("b"), held],
      [quote(undefined), held],
      [quote("a", {}, { type: "20' DC" }), held],
      [quote("a", {}, { qty: 0 }), held],
      [quote("a"), null],
      [quote("b", { containerLines: undefined }), null],
      [quote("b", { unitPrice: 0 }), null],
      [quote("b", { basis: "lumpsum" }), null],
    ];
    for (const [data, expected] of cases) expect([containerSendBlock(data), containerGateMessage(data)]).toEqual([expected, expected]);
  });

  it("says what the server says, for every container type and either side of its limit", () => {
    expect(CONTAINER_TYPES.length).toBeGreaterThan(5);
    for (const type of [...CONTAINER_TYPES, "20' GP", "40' GP", "no such type"]) {
      for (const weight of [undefined, 0, 26000, 27970, 27971, 28250, 28251, 28400, 28401, 28500, 28501, 29500, 40000, 47401, 60000]) {
        for (const reefer of [undefined, { setPoint: -18 }, { setPoint: 5, toleranceRequired: true }, { setPoint: 5, toleranceRequired: true, tolerance: 2 }]) {
          const quote = fcl(type, weight, { reefer } as Partial<SalesQuoteData>);
          expect(containerSendBlock(quote), `${type} ${weight}`).toBe(containerGateMessage(quote));
        }
      }
    }
    const lcl = { ...fcl("40' HC", 99999), serviceType: "Sea LCL" } as SalesQuoteData;
    expect([containerSendBlock(lcl), containerGateMessage(lcl)]).toEqual([null, null]);
  });
});
