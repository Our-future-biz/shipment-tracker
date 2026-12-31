import { describe, expect, it } from "vitest";
import { CANCELLED_STATUS } from "@/lib/enums";
import { cargoOf, cargoSum, onRoute } from "./linkPick";

const none = { status: "", pcs: "", totalGrossWeightKg: "", totalWeightTons: null, totalVolumeM3: "", totalVolumeCbm: null };

describe("the cargo in the window that links shipments (Council Outlay 17, H6)", () => {
  it("is the cargo rows' figures, else the typed ones", () => {
    expect(cargoOf({ ...none, pcs: "4", totalGrossWeightKg: "1,200.5", totalWeightTons: "9", totalVolumeM3: "3.2" })).toMatchObject({ pieces: "4", weightKg: "1,200.5", volumeM3: "3.2" });
    expect(cargoOf({ ...none, totalWeightTons: "1.2500", totalVolumeCbm: "3.5000" })).toMatchObject({ pieces: "", weightKg: "1,250", volumeM3: "3.5" });
  });
  it("adds up, saying where some have no figure, without cancelled and Short-shipped ones", () => {
    const row = (pieces: string, weightKg: string, more: object = {}) => ({ status: "", pieces, weightKg, volumeM3: "", ...more });
    expect(cargoSum([row("4", "1,000"), row("6", "")])).toBe("10 colli · 1,000 kg (1 of 2)");
    expect(cargoSum([row("4", "1,000"), row("6", "5", { status: CANCELLED_STATUS }), row("9", "5", { leftBehind: true })])).toBe("4 colli · 1,000 kg");
    expect(cargoSum([row("", "")])).toBe("");
  });
});

it("a route is the same by its ports' codes, whatever they are called", () => {
  const mj = { pol: "Shanghai (CNSHA)", pod: "Hamburg (DEHAM)" };
  expect(onRoute(mj, { pol: "SHANGHAI PORT (CNSHA)", pod: "Hamburg (DEHAM)" })).toBe(true);
  expect(onRoute(mj, { pol: "Ningbo (CNNGB)", pod: "Hamburg (DEHAM)" })).toBe(false);
  expect(onRoute(mj, { pol: "", pod: "Hamburg (DEHAM)" })).toBe(false);
  expect(onRoute({ pol: "", pod: "hamburg" }, { pol: "x", pod: "Hamburg" })).toBe(true);
  expect(onRoute({ ...mj, tradeDirection: "Import" }, { ...mj, tradeDirection: "Export" })).toBe(false);
  expect(onRoute({ ...mj, tradeDirection: "Import" }, { ...mj, tradeDirection: "" })).toBe(true);
  expect(onRoute({ pol: "", pod: null }, { pol: "", pod: "" })).toBe(false);
});
