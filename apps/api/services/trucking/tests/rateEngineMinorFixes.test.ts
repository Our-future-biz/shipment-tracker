import { describe, expect, it, vi } from "vitest";

// The engine is pure; only the settings rules it imports load encore.dev/api.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
import { isPriced, rateOnVersion, type RatingTariff, type Shipment } from "../lib/rateEngine";
import type { PricedSide, TariffVersionInput } from "../interfaces/interfaces";

const input: TariffVersionInput = {
  validFrom: "2026-01-01",
  validTo: null,
  factors: { kgPerLdm: 1750, kgPerCbm: 250, kgPerPalletPlace: 400 },
  rounding: { weightStepKg: 1, moneyStep: 0.01 },
  zones: [{ code: "1", label: "Praha", postcodeFrom: "10000", postcodeTo: "19999", remote: false }],
  bands: [{ id: "b", basis: "KG", fromExcl: 0, toIncl: null }],
  rates: [{ serviceLevel: "D1", zoneCode: "1", bandId: "b", amount: 5, priceType: "PER_UNIT" }],
  minCharges: [],
  surcharges: [{ code: "NON_STACKABLE", calc: "PER_PALLET", value: 150, min: null, onBasePlusSurcharges: false }],
  notes: "",
};
const tariff: RatingTariff = { id: "t1", name: "Standard LTL", ownerCustomerId: null, ownerName: null, currency: "CZK", zoneBy: "DESTINATION" };
const extras = { adr: false, tailLift: false, avizace: false, timeWindow: false, b2c: false, nonStackable: true, waitingHours: 0, declaredValueCzk: null };
const ship = (palletPlaces: number): Shipment => ({ fromPostcode: "15000", toPostcode: "11000", pickupDate: "2026-12-16", palletPlaces, ldm: 0, weightKg: 300, cbm: 0, extras });
const rate = (s: Shipment) => {
  const r = rateOnVersion(tariff, { id: "v1", versionNo: 1, input }, "D1", s, [], null);
  if (!isPriced(r)) throw new Error(r.reason);
  return r as PricedSide;
};

describe("a per-pallet surcharge on a load given by weight only (TRC-1775)", () => {
  it("says on the line and as a finding that the pallet places are needed, instead of a silent 0", () => {
    const r = rate(ship(0));
    expect(r.lines.find((l) => l.code === "NON_STACKABLE")).toMatchObject({ amount: 0, label: "Non-stackable goods — not charged: give the pallet places" });
    expect(r.findings).toEqual(["Non-stackable goods is charged per pallet place: give the pallet places"]);
  });

  it("charges it as before when the pallet places are given", () => {
    const r = rate(ship(2));
    expect(r.lines.find((l) => l.code === "NON_STACKABLE")).toMatchObject({ amount: 300, label: "Non-stackable goods" });
    expect(r.findings).toBeUndefined();
  });
});
