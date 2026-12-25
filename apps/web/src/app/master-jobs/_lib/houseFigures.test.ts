import { describe, expect, it } from "vitest";
import { CANCELLED_STATUS } from "@/lib/enums";
import { figure, houseTotal, tableMinWidth } from "./houseFigures";

const house = (pieces: string, more: object = {}) => ({ status: "", pieces, weightKg: "", volumeM3: "", ...more });

describe("a figure typed or formatted", () => {
  it("reads a decimal comma, thousands, and words after the number (faults 87, 88)", () => {
    const read = { "1,5": 1.5, "0,333": 0.333, "1,234.5": 1234.5, "1,234,567": 1234567, "1 200": 1200, "1\u00a0200": 1200, "12 palet": 12, "5": 5, "1.25": 1.25, "1200": 1200 };
    for (const [text, n] of Object.entries(read)) expect(figure(text), text).toBe(n);
  });
  it("gives none for a text with no number or several", () => {
    for (const text of ["", "palety", "2 palety 3 kartony", "1-2", "1.234.567"]) expect(figure(text), text).toBeNull();
  });
});

describe("the totals", () => {
  it("leave a cancelled shipment out (fault 85)", () => {
    expect(houseTotal([house("3", { status: CANCELLED_STATUS }), house("2")], "pieces")).toEqual({ total: 2, have: 1, of: 1, unread: false });
  });
  it("say how many shipments have the figure, and that a text could not be read", () => {
    expect(houseTotal([house("1 200"), house("12 palet"), house("5")], "pieces")).toMatchObject({ total: 1217, have: 3, of: 3, unread: false });
    expect(houseTotal([house("5"), house("")], "pieces")).toMatchObject({ total: 5, have: 1, of: 2, unread: false });
    expect(houseTotal([house("5"), house("palety")], "pieces")).toMatchObject({ have: 1, of: 2, unread: true });
  });
  it("add up the figures before they were rounded (fault 89)", () => {
    const third = house("", { volumeM3: "0.33", volumeM3Exact: 0.333 });
    expect(houseTotal([third, third, third], "volumeM3").total).toBe(0.999);
    expect(houseTotal([house("", { volumeM3: "0.33" })], "volumeM3").total).toBe(0.33);
  });
});

it("a column dragged wider widens the table, and one dragged narrower leaves it (fault 100)", () => {
  const width = (sized: Record<string, number>) => tableMinWidth(900, { customer: 190, shipper: 103 }, (k) => sized[k]);
  expect(width({})).toBe(900);
  expect(width({ customer: 390 })).toBe(1100);
  expect(width({ customer: 50, shipper: 203 })).toBe(1000);
});
