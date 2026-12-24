import { describe, expect, it } from "vitest";
import type { CostLine } from "@/app/sales/_lib/types";
import { sellingFromBuying, sellingProblem } from "./AddToSellingDialog";

const buying: CostLine = {
  type: "Ocean freight",
  chargeCode: "ocean_freight",
  description: "SHA–HAM 40HC",
  supplier: "COSCO",
  supplierCustomerId: "c1",
  currency: "USD",
  amount: 750,
  tariffRef: "T-1",
};

// SA30-2175: a markup of -150 % on 1,000 put a selling line of -500 on the quote.
describe("sellingProblem", () => {
  it("refuses a selling price below 0, and nothing else", () => {
    expect(sellingProblem(-500)).toMatch(/below 0/);
    expect(sellingProblem(0)).toBeNull();
    expect(sellingProblem(500)).toBeNull();
    expect(sellingProblem(null)).toBeNull();
  });
});

describe("sellingFromBuying", () => {
  it("takes the charge, description and currency, and marks the amount up", () => {
    expect(sellingFromBuying(buying, 20)).toEqual({ type: "Ocean freight", chargeCode: "ocean_freight", description: "SHA–HAM 40HC", currency: "USD", amount: 900, value: 1 });
  });

  it("leaves the supplier and the tariff on the buying side", () => {
    const selling = sellingFromBuying(buying, 0);
    expect(selling).not.toHaveProperty("supplier");
    expect(selling).not.toHaveProperty("tariffRef");
    expect(selling.amount).toBe(750);
  });

  it("marks a W/M line up per W/M and keeps its quantity and basis", () => {
    const selling = sellingFromBuying({ ...buying, value: 7.551, basis: "wm", qty: 7.551, unit: "W/M", unitPrice: 40, amount: 302.04 }, 10);
    expect(selling).toMatchObject({ value: 7.551, basis: "wm", qty: 7.551, unit: "W/M", unitPrice: 44, amount: 332.24 });
  });

  it("marks a line per chargeable kg up per kg and keeps its kilos and basis", () => {
    const selling = sellingFromBuying({ ...buying, value: 640, basis: "kg", qty: 640, unit: "chargeable kg", unitPrice: 1.75, amount: 1120 }, 20);
    expect(selling).toMatchObject({ value: 640, basis: "kg", qty: 640, unit: "chargeable kg", unitPrice: 2.1, amount: 1344 });
  });

  it("keeps the containers a line per container is for", () => {
    const selling = sellingFromBuying({ ...buying, basis: "container", containerType: "40' HC", containerLines: ["a"], qty: 2, unitPrice: 500, amount: 1000 }, 10);
    expect(selling).toMatchObject({ basis: "container", containerType: "40' HC", containerLines: ["a"], unitPrice: 550 });
  });

  it("rounds to cents", () => {
    expect(sellingFromBuying({ ...buying, amount: 33.33 }, 15).amount).toBe(38.33);
  });
});
