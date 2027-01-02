import { describe, expect, it } from "vitest";
import type { interfaces } from "@/lib/api/client";
import { boxesToPrice, inlandAskOf, inlandLines, inlandRequest, oceanLines, oceanRequest, placeCode, withoutType } from "./tariffEstimates";

const HC = { type: "40' HC", qty: 2, cargoKg: null };
const ASK = { pol: "Hamburg (DEHAM)", pod: "Shanghai (CNSHA)", dangerous: true };
const mj = (over: object = {}) => ({ tradeDirection: "Import", pol: "Shanghai (CNSHA)", pod: "Hamburg (DEHAM)", hub: "Praha (CZPRG)", destination: "Brno (CZBRQ)", ...over });

describe("the containers to price", () => {
  it("are those with a number and the planned ones without, else those of Equipment", () => {
    const planned = [{ type: "40' HC", containerNumber: "" }, { type: "20' DC", containerNumber: "MSKU1234565" }, { type: "", containerNumber: "" }];
    expect(boxesToPrice([{ type: "20' GP", containerNumber: "MSKU1234565" }], planned, "9 x 45' HQ")).toEqual([{ type: "20' DC", qty: 1, cargoKg: null }, { ...HC, qty: 1 }]);
    expect(withoutType([{ type: "20' GP", containerNumber: "MSKU1234565" }, { type: " ", containerNumber: "" }], planned)).toBe(2);
    // A planned one taken off Containers again still ships.
    expect(boxesToPrice([], planned, "")).toEqual([{ ...HC, qty: 1 }, { type: "20' DC", qty: 1, cargoKg: null }]);
    expect(boxesToPrice([], [], "2 x 40' HC")).toEqual([HC]);
    expect(boxesToPrice([], [], "")).toEqual([]);
  });
});

describe("what the tariffs are asked for", () => {
  it("is the route with its codes, or in words what is missing", () => {
    expect(oceanRequest(ASK, "export", "2027-01-04", [HC, { ...HC, type: "20' DC", qty: 0 }])).toEqual({ direction: "export", polCode: "DEHAM", podCode: "CNSHA", comparePols: false, date: "2027-01-04", containers: [{ type: "40' HC", qty: 2 }], dangerous: true });
    expect(oceanRequest(ASK, null, "2027-01-04", [HC])).toContain("Trade Direction");
    expect(oceanRequest(ASK, "export", "2027-01-04", [{ ...HC, qty: 0 }])).toContain("No container");
    expect(oceanRequest({ ...ASK, pol: "Hamburg" }, "export", "2027-01-04", [HC])).toBe("Choose the Port of Loading");
    expect(oceanRequest({ ...ASK, pod: "" }, "export", "2027-01-04", [HC])).toBe("Choose the Port of Discharge");
  });

  it("takes the inland place of the way the goods go", () => {
    expect(inlandAskOf(mj())).toEqual({ port: "DEHAM", place: "Brno", country: "CZ" });
    expect(inlandAskOf(mj({ destination: "" }))).toMatchObject({ place: "Praha" });
    expect(inlandAskOf(mj({ tradeDirection: "Export", pol: "Koper (SIKOP)", hub: "Žilina (SKILZ)" }))).toEqual({ port: "SIKOP", place: "Žilina", country: "SK" });
    expect(inlandAskOf(mj({ pod: "Shanghai (CNSHA)", destination: "Terminal", hub: "" }))).toEqual({ port: null, place: "Terminal", country: "CZ" });
    expect(inlandRequest(inlandAskOf(mj()), "import", "2027-01-04", [{ ...HC, cargoKg: 18000 }])).toEqual({ port: "DEHAM", direction: "import", place: "Brno", country: "CZ", date: "2027-01-04", containers: [{ ...HC, cargoKg: 18000 }] });
    expect(inlandRequest({ port: null, place: "Brno", country: "CZ" }, "import", "2027-01-04", [HC])).toContain("Hamburg");
    expect(inlandRequest({ port: "DEHAM", place: " ", country: "CZ" }, "import", "2027-01-04", [HC])).toContain("inland place");
    expect(placeCode("Praha Uhrineves, Praha 10 (CZ-IT326)")).toBe("");
  });
});

describe("the lines an offer becomes", () => {
  const offer = {
    supplierName: "Some Line", supplierCustomerId: "c1", via: "Busan",
    lines: [{ type: "40' HC", qty: 2, price: 1200.5, amount: 2401, currency: "USD" }],
    surcharges: [
      { code: "BAF", name: "Bunker", charge: "fcl_baf", units: 4, rate: 0.125, total: 0.5, currency: "EUR" },
      { code: "ISPS", name: "Security", charge: "other", units: 2, rate: 15, total: 30, currency: "EUR" },
    ],
  } as unknown as interfaces.OceanOffer;

  it("are the freight per type and each surcharge, coming to what the offer comes to", () => {
    const lines = oceanLines(offer, ASK);
    expect(lines.map((l) => [l.category, l.description, l.estQty, l.estAmount, l.estCurrency])).toEqual([
      ["ocean_freight", "Hamburg → Shanghai via Busan, 40' HC", "2", "1200.5", "USD"],
      ["fcl_baf", "BAF – Bunker", "1", "0.5", "EUR"],
      ["other", "ISPS – Security", "2", "15", "EUR"],
    ]);
    expect(lines.every((l) => l.vendor === "Some Line" && l.supplierCustomerId === "c1" && l.splitMethod === "wm")).toBe(true);
    expect(new Set(lines.map((l) => l.lineId)).size).toBe(3);
  });

  it("are the haulage the way the goods go", () => {
    const rail = { ...offer, currency: "EUR", place: "Brno", via: "", lines: [{ type: "40' HC", qty: 2, price: 700, amount: 1400 }] } as unknown as interfaces.RailOffer;
    expect(inlandLines(rail, "DEHAM", "import")[0]).toMatchObject({ category: "inland_haulage", description: "Rail Hamburg → Brno, 40' HC", estQty: "2", estAmount: "700", estCurrency: "EUR" });
    expect(inlandLines(rail, "DEHAM", "export")[0]!.description).toBe("Rail Brno → Hamburg, 40' HC");
  });
});
