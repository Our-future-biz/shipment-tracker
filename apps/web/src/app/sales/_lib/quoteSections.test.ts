import { describe, expect, it } from "vitest";
import { hasSection, pickCarried, pickSections } from "./quoteSections";
import type { SalesQuoteData } from "./types";

const SERVICE = "11111111-1111-4111-8111-111111111111";

describe("the Routing section of a quote", () => {
  const source: SalesQuoteData = { origin: "Shanghai", destination: "Praha", pol: "CNSHA", pod: "DEHAM", serviceType: "Sea LCL", coLoadingServiceId: SERVICE };

  it("takes the Co-Loading service picked in Routing with the route: Duplicate keeps it", () => {
    expect(pickSections(source, ["routing"])).toMatchObject({ origin: "Shanghai", pod: "DEHAM", coLoadingServiceId: SERVICE });
    expect(hasSection({ coLoadingServiceId: SERVICE }, "routing")).toBe(true);
  });

  it("copied from a quote without one, leaves none of the old service under the new route", () => {
    const patch = pickSections({ origin: "Busan", pod: "DEHAM" }, ["routing"]);
    expect(patch).toHaveProperty("coLoadingServiceId", undefined);
    expect({ ...source, ...patch }.coLoadingServiceId).toBeUndefined();
  });

  it("copied from a shipment, which names no service, keeps the quote's own", () => {
    expect(pickCarried({ origin: "Busan" }, ["routing"])).not.toHaveProperty("coLoadingServiceId");
  });
});

describe("pricing with charges for some of the container lines", () => {
  const source = {
    containers: [{ qty: 2, type: "40' HC", id: "a" }, { qty: 1, type: "40' HC", id: "b" }],
    buyingLines: [{ type: "Ocean freight", description: "", currency: "USD", amount: 3800, basis: "container" as const, containerType: "40' HC", containerLines: ["a"] }],
  };

  it("keeps them when the cargo comes along, and counts every box of the type when it does not", () => {
    expect(pickSections(source, ["cargo", "pricing"]).buyingLines![0]!.containerLines).toEqual(["a"]);
    expect(pickSections(source, ["pricing"]).buyingLines![0]).not.toHaveProperty("containerLines");
  });
});
