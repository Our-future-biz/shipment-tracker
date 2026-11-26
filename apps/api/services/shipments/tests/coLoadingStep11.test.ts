import { describe, expect, it } from "vitest";
import { arrivalOf, transitProblem } from "../lib/coLoadingSettings";
import { serviceFillers } from "../lib/coLoadingFillers";

// Owl Council 2, step 11: a sailing's arrival from the service's transit days (S7), and who fills the
// box and who is missing (S12).

describe("a sailing's arrival (S7)", () => {
  it("is the departure plus the days at sea, and the days to the hub after that", () => {
    expect(arrivalOf("2026-12-03", { transitDays: 18, hubDays: 3 })).toEqual({ etaPort: "2026-12-21", availableAtHub: "2026-12-24" });
    // Over a month's and a year's end.
    expect(arrivalOf("2026-12-20", { transitDays: 14, hubDays: 2 })).toEqual({ etaPort: "2027-01-03", availableAtHub: "2027-01-05" });
    expect(arrivalOf("2026-12-03", { transitDays: 18, hubDays: null })).toEqual({ etaPort: "2026-12-21", availableAtHub: null });
  });

  it("is not known without a departure date or days at sea", () => {
    expect(arrivalOf(null, { transitDays: 18, hubDays: 3 })).toEqual({ etaPort: null, availableAtHub: null });
    expect(arrivalOf("2026-12-03", { transitDays: null, hubDays: 3 })).toEqual({ etaPort: null, availableAtHub: null });
    expect(arrivalOf("2026-12-03", null)).toEqual({ etaPort: null, availableAtHub: null });
  });

  it("takes whole days within reason, the days at sea before the days to the hub", () => {
    expect(transitProblem(18, 3)).toBeNull();
    expect(transitProblem(null, null)).toBeNull();
    expect(transitProblem(0, 0)).toBeNull();
    expect(transitProblem(-1, null)).toMatch(/Days at sea/);
    expect(transitProblem(121, null)).toMatch(/0 to 120/);
    expect(transitProblem(18.5, null)).toMatch(/whole number/);
    expect(transitProblem(18, 61)).toMatch(/Days to the hub/);
    expect(transitProblem(null, 3)).toMatch(/days at sea first/);
  });
});

describe("who fills the box (S12)", () => {
  const row = (customer: string, freightTons: number, counted = true) => ({ customer, freightTons, counted });
  const sailing = (departureDate: string, rows: ReturnType<typeof row>[]) => ({ departureDate, rows });
  const today = "2026-11-26";

  it("adds up each customer's W/M over the last eight sailings that left, most first, with its share", () => {
    const sailings = [
      sailing("2026-11-20", [row("Alfa s.r.o.", 6), row("Beta GmbH", 2), row("Gama", 9, false)]),
      sailing("2026-11-13", [row(" alfa  S.R.O. ", 4)]),
      // Not left yet: not counted.
      sailing("2026-12-04", [row("Delta", 20)]),
      sailing("2026-10-02", [row("Beta GmbH", 8)]),
    ];
    const got = serviceFillers(sailings, today);
    expect(got).toMatchObject({ sailings: 3, from: "2026-10-02", to: "2026-11-20", totalWm: 20 });
    expect(got.customers).toEqual([
      { customer: "Alfa s.r.o.", wm: 10, sharePct: 50, shipments: 2, sailings: 2, lastDeparture: "2026-11-20", notSeen: false },
      { customer: "Beta GmbH", wm: 10, sharePct: 50, shipments: 2, sailings: 2, lastDeparture: "2026-11-20", notSeen: false },
    ]);
  });

  it("names those whose last sailing left more than four weeks ago", () => {
    const got = serviceFillers([sailing("2026-11-20", [row("Alfa", 1)]), sailing("2026-10-20", [row("Beta", 3)]), sailing("2026-10-29", [row("Gama", 1)])], today);
    expect(got.customers.map((c) => [c.customer, c.notSeen])).toEqual([
      ["Beta", true],
      ["Alfa", false],
      // 28 days ago exactly is not more than four weeks.
      ["Gama", false],
    ]);
  });

  it("counts only the last eight sailings", () => {
    const many = Array.from({ length: 10 }, (_, i) => sailing(`2026-0${(i % 9) + 1}-1${i % 2}`, [row(`C${i}`, 1)]));
    expect(serviceFillers(many, today).sailings).toBe(8);
    expect(serviceFillers([], today)).toEqual({ sailings: 0, from: "", to: "", totalWm: 0, customers: [] });
  });
});
