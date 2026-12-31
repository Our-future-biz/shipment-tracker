import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import { checkMeasured, countedAs, measuredItem, measuredWords } from "../lib/coLoadingAgentMeasure";
import { agentPlan } from "../lib/coLoadingAgentPlan";
import { NOT_STACKABLE } from "../lib/cargoProjection";

const declared = { colli: 10, weightKg: 1200, volumeCbm: 0 };
const none = { colli: null, weightKg: null, volumeCbm: null };

describe("what a handling agent measured", () => {
  it("is each figure it has, and none of them alone is needed", () => {
    expect(checkMeasured({ ...none, damage: " " })).toEqual({ figures: null, damage: "" });
    expect(checkMeasured({ ...none, damage: " Wet carton " })).toEqual({ figures: null, damage: "Wet carton" });
    expect(checkMeasured({ colli: 9, weightKg: 1250.44, volumeCbm: null, damage: "" })).toEqual({ figures: { colli: 9, weightKg: 1250.4, volumeCbm: null }, damage: "" });
  });
  it("is refused when it is no real figure, or its note is too long", () => {
    for (const bad of [{ colli: 0 }, { colli: 1.5 }, { colli: Number.NaN }, { weightKg: 0.04 }, { weightKg: -1 }, { weightKg: Number.NaN }, { volumeCbm: 0 }, { volumeCbm: 1e6 }]) expect(checkMeasured({ ...none, damage: "", ...bad }), JSON.stringify(bad)).toHaveProperty("error");
    expect(checkMeasured({ ...none, damage: "x".repeat(301) })).toHaveProperty("error");
  });
  it("is told beside what is declared", () => {
    expect(measuredWords({ colli: 9, weightKg: 1200, volumeCbm: 8.25 }, declared)).toBe("Measured 9 colli (declared 10), 1,200 kg (as declared), 8.25 cbm (not declared)");
    expect(measuredWords({ ...none, weightKg: 1250.5 }, declared)).toBe("Measured 1,250.5 kg (declared 1,200)");
  });
  it("counts once accepted, and the declared figure where none was measured", () => {
    expect(countedAs(declared, null)).toBe(declared);
    expect(countedAs(declared, { colli: null, weightKg: 1300, volumeCbm: 8 })).toEqual({ colli: 10, weightKg: 1300, volumeCbm: 8 });
  });
  it("waits for us when it differs, or when others were accepted before it", () => {
    const at = new Date("2026-12-30T10:00:00Z");
    const [other, as] = [{ ...none, colli: 9 }, { ...none, colli: 10 }];
    const of = (measured: typeof other | null, accepted: typeof other | null) => measuredItem({ measured, measuredAt: at, accepted }, declared);
    expect(of(null, null)).toBeNull();
    expect(of(other, null)).toEqual({ ...other, at: at.toISOString(), differs: true, accepted: false, toAccept: true });
    expect(of(other, { ...other })).toMatchObject({ accepted: true, toAccept: false });
    expect(of(as, null)).toMatchObject({ differs: false, toAccept: false });
    expect(of(as, other)).toMatchObject({ differs: false, accepted: false, toAccept: true });
  });
});

describe("what a handling agent plans by", () => {
  const shipment = { shipperContact: "Mr Li, typed", shipperContactId: "c1", pickupAddress: "1 Harbour Rd, Shanghai", pickupPostcode: "200000", pickupCountry: "CN", customerReference: " PO 77 ", cargoReadinessDate: "2027-01-05", outOfGauge: "Yes" };
  const line = { pieces: "2", lengthCm: "120", widthCm: "80", heightCm: "100", weightPerPcKg: "250", stackable: "", packageType: "Pallet" };
  it("is the shipper's contact, where and when to collect, and the pieces", () => {
    expect(agentPlan(shipment, [line, { ...line, lengthCm: "", weightPerPcKg: "", stackable: NOT_STACKABLE }], [{ id: "c1", name: "Li Wei", email: "li@example.com", phone: "+86 1" }])).toEqual({
      contact: "Li Wei, +86 1, li@example.com",
      pickup: "1 Harbour Rd, Shanghai, 200000, CN",
      readyOn: "2027-01-05",
      orderReference: "PO 77",
      pieces: ["2 × 120 × 80 × 100 cm, 250 kg each, Pallet", "2 colli, Pallet, not stackable"],
      notStackable: true,
      outOfGauge: true,
    });
  });
  it("is the contact as typed when it is not linked, or could not be read", () => {
    expect(agentPlan(shipment, [], []).contact).toBe("Mr Li, typed");
    expect(agentPlan({ ...shipment, shipperContact: "", shipperContactId: null, pickupAddress: "", pickupPostcode: null, pickupCountry: null, outOfGauge: "" }, [], [])).toMatchObject({ contact: "", pickup: "", pieces: [], notStackable: false, outOfGauge: false });
  });
  it("lists no more lines than can be read", () => {
    const { pieces } = agentPlan(shipment, Array.from({ length: 33 }, () => line), []);
    expect([pieces.length, pieces.at(-1)]).toEqual([31, "and 3 more lines"]);
  });
});
