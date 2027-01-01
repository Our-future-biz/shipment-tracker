import { describe, expect, it } from "vitest";
import { serviceFillers } from "../lib/coLoadingFillers";
import { fillerSailings, LEFT_SHOWN, leftAsked, ON_WATER_SHOWN, pageSailings } from "../lib/coLoadingServicePage";

const TODAY = "2027-01-15";
const day = (back: number) => new Date(Date.parse(`${TODAY}T00:00:00Z`) - back * 86_400_000).toISOString().slice(0, 10);
const sailing = (id: string, stage: string, departureDate: string | null, more: object = {}) => ({ id, stage, departureDate, cutoffDate: null as string | null, createdAt: new Date("2026-01-01"), ...more });
const none = () => false;
const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

describe("the sailings a service's page shows (Council Outlay 19, T1)", () => {
  const done = Array.from({ length: 30 }, (_, i) => sailing(`done-${i}`, "devanned", day(20 + i * 7)));

  it("shows the last eight that are done and says how many older there are", () => {
    const { shown, older } = pageSailings(done, "import", LEFT_SHOWN, none);
    expect(ids(shown)).toEqual(Array.from({ length: 8 }, (_, i) => `done-${i}`));
    expect(older).toBe(22);
    expect(pageSailings(done, "import", 28, none)).toMatchObject({ older: 2 });
    expect(pageSailings(done, "import", 48, none)).toMatchObject({ older: 0 });
  });

  it("always shows one to come, a late one, one on the water and an old one with something open", () => {
    const rows = [...done, sailing("next", "open", day(-7)), sailing("undated", "closed", null), sailing("late", "open", day(300)), sailing("water", "departed", day(300)), sailing("arrived", "arrived", day(300))];
    const { shown, older } = pageSailings(rows, "import", LEFT_SHOWN, (id) => id === "done-29");
    expect(ids(shown)).toEqual(expect.arrayContaining(["next", "undated", "late", "water", "arrived", "done-29"]));
    // The one with something open takes no place among the eight.
    expect(shown).toHaveLength(8 + 6);
    expect(older).toBe(21);
  });

  it("counts an Arrived export box as done: it is unpacked abroad", () => {
    expect(pageSailings([...done, sailing("arrived", "arrived", day(300))], "export", LEFT_SHOWN, none)).toMatchObject({ older: 23 });
  });

  it("does not grow where nobody sets Devanned: past the limit the older boxes on the water are listed with the done ones", () => {
    const water = Array.from({ length: ON_WATER_SHOWN + 20 }, (_, i) => sailing(`w-${i}`, "departed", day(i * 7)));
    const { shown, older } = pageSailings(water, "import", LEFT_SHOWN, none);
    expect(shown).toHaveLength(ON_WATER_SHOWN + LEFT_SHOWN);
    expect(older).toBe(12);
  });

  it("reads how many are asked for as a whole number, never fewer than eight", () => {
    expect([undefined, NaN, -5, 3, 28, 28.9, 1e9].map(leftAsked)).toEqual([8, 8, 8, 8, 28, 28, 1000]);
  });
});

describe("the sailings Who fills the box reads", () => {
  const rows = (customer: string, loadState = "loaded") => [{ customer, customerId: customer, counted: true, loadState, freightTons: 1 }];

  it("gives the same answer as reading them all", () => {
    const all = [
      ...Array.from({ length: 40 }, (_, i) => ({ ...sailing(`s-${i}`, i % 3 ? "devanned" : "open", day(5 + i * 6)), rows: i === 6 ? [] : rows(`C${i % 11}`, i === 2 ? "short_shipped" : "loaded") })),
      { ...sailing("next", "open", day(-7)), rows: rows("C9") },
    ];
    const picked = fillerSailings(all, TODAY, (s) => s.rows.length);
    expect(picked.length).toBeLessThan(15);
    expect(serviceFillers(picked, TODAY)).toEqual(serviceFillers(all, TODAY));
    expect(serviceFillers(all, TODAY).customers.some((c) => c.notSeen)).toBe(true);
  });
});
