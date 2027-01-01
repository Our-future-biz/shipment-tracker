import { describe, expect, it } from "vitest";
import { redMarks } from "../../../../../api/services/shipments/lib/coLoadingToday";
import type { interfaces } from "@/lib/api/client";
import { toLookAtHref, toLookAtWords } from "@/lib/sailingsToLookAt";
import { sailingAttention, waterAttention } from "./attention";
import { boardDirectionOf, boardRows, boardShowOf, cancelledShown, cancelledToDo, coordinatedBy, scopedBoard, todayCounts, waitingOnce, weekOf, type BoardShow } from "./today";

// The morning view (Council Outlay 19, step 3). A Monday.
const TODAY = "2027-01-04";
type Sailing = interfaces.CoLoadingBoardSailing;
const sailing = (id: string, more: object = {}) => ({ id, serviceId: "imp", vessel: id, voyage: "", stage: "open", cutoffDate: "2027-01-20", departureDate: "2027-01-25", createdAt: "2026-12-01", fill: null, free: { cbm: null, kg: null }, cancelled: 0, dangerous: 0, notTold: 0, ...more }) as unknown as Sailing;
const service = (id: string, more: object = {}) => ({ id, name: id, frequency: "ad_hoc", waiting: 0, direction: "import", coordinatorIds: [], agentWaiting: 0, ...more }) as interfaces.CoLoadingBoardService;
const over = { volume: { pct: 104, state: "over" }, weight: null, fullPct: 104, shipments: 3, missing: 0 };

const board = {
  services: [service("imp", { waiting: 4, coordinatorIds: ["eva"], agentWaiting: 2 }), service("exp", { direction: "export", waiting: 1 })],
  sailings: [
    sailing("near", { cutoffDate: "2027-01-06", fill: { volume: null, weight: null, fullPct: null, shipments: 1, missing: 0, waiting: 1 } }),
    sailing("late", { cutoffDate: "2026-12-20", departureDate: "2026-12-28" }),
    sailing("full", { serviceId: "exp", fill: over, notTold: 1 }),
    sailing("calm", { serviceId: "exp" }),
  ],
  onTheWater: [sailing("left", { stage: "departed", departureDate: "2027-01-02", notTold: 2 })],
  slippedBefore: [{ serviceId: "exp", sailings: 3 }],
} as unknown as interfaces.CoLoadingBoard;
const ids = (show: BoardShow | null, of = board) => {
  const r = boardRows(of, show, TODAY, () => undefined);
  return [r.services.map((s) => s.id), r.sailings.map((s) => s.id), r.onTheWater.map((s) => s.id)];
};

describe("the Today strip (K4)", () => {
  it("counts six things, and a click on each leaves exactly those on the board", () => {
    expect(todayCounts(board, TODAY).map((c) => [c.key, c.n])).toEqual([["cutoff", 1], ["late", 4], ["over", 1], ["agent", 2], ["told", 3], ["waiting", 5]]);
    expect(ids("cutoff")).toEqual([[], ["near"], []]);
    // Those that slipped longer ago are counted by their service, not listed.
    expect(ids("late")).toEqual([["exp"], ["late"], []]);
    expect(ids("over")).toEqual([[], ["full"], []]);
    expect(ids("agent")).toEqual([["imp"], ["near"], []]);
    expect(ids("told")).toEqual([[], ["full"], ["left"]]);
    expect(ids("waiting")).toEqual([["imp", "exp"], [], []]);
  });

  it("says nothing is known, never 0, where the API could not count", () => {
    const old = { ...board, services: board.services.map((s) => ({ ...s, agentWaiting: undefined })), sailings: [sailing("x", { notTold: undefined })], onTheWater: [] };
    expect(todayCounts(old, TODAY).filter((c) => c.n === null).map((c) => c.key)).toEqual(["agent", "told"]);
    // No sailing at all: there is nobody to tell.
    expect(todayCounts({ ...board, sailings: [], onTheWater: [] }, TODAY).find((c) => c.key === "told")!.n).toBe(0);
  });

  it("counts the shipments of two services of one lane once", () => {
    expect(waitingOnce([service("A", { waiting: 4, sameLaneAs: "B" }), service("B", { waiting: 4, sameLaneAs: "A" }), service("C", { waiting: 1 })])).toBe(5);
    expect(waitingOnce([service("B", { waiting: 4, sameLaneAs: "A" })])).toBe(4);
  });
});

describe("the board's filters (K8)", () => {
  it("shows all, what needs a look, the red marks, and this week's cut-offs", () => {
    expect(ids(null)).toEqual([["imp", "exp"], ["near", "late", "full", "calm"], ["left"]]);
    expect(ids("look")).toEqual([["imp", "exp"], ["near", "late", "full"], ["left"]]);
    expect(ids("red")).toEqual([[], ["late", "full"], []]);
    expect(ids("week")).toEqual([[], ["near"], []]);
    expect([weekOf(TODAY), weekOf("2027-01-10"), weekOf("2027-01-11").from]).toEqual([{ from: "2027-01-04", to: "2027-01-10" }, { from: "2027-01-04", to: "2027-01-10" }, "2027-01-11"]);
  });

  it("is narrowed to one direction and to the services a person coordinates, older slipped sailings too", () => {
    expect(scopedBoard(board, {})).toBe(board);
    expect(scopedBoard(board, { direction: "export" })).toMatchObject({ services: [{ id: "exp" }], sailings: [{ id: "full" }, { id: "calm" }], onTheWater: [], slippedBefore: [{ sailings: 3 }] });
    expect(scopedBoard(board, { mineOf: "eva" })).toMatchObject({ services: [{ id: "imp" }], sailings: [{ id: "near" }, { id: "late" }], onTheWater: [{ id: "left" }], slippedBefore: [] });
    expect(ids(null, scopedBoard(board, { mineOf: "eva", direction: "export" }))).toEqual([[], [], []]);
    expect([coordinatedBy(board.services, undefined), coordinatedBy([{}], "eva")]).toEqual([[], []]);
  });

  it("takes from the address only what it knows", () => {
    expect([boardShowOf("red"), boardShowOf("x"), boardShowOf(null), boardDirectionOf("import"), boardDirectionOf("up")]).toEqual(["red", null, null, "import", null]);
  });
});

describe("the bell about a box (K5)", () => {
  it("leads to the one sailing, or to the red ones - a coordinator's own services only, a manager's all", () => {
    const one = { sailingId: "s", serviceId: "v" };
    expect([toLookAtHref({ count: 1, sailings: [one] }, false), toLookAtHref({ count: 2, sailings: [one] }, true), toLookAtHref({ count: 2, sailings: [one] }, false)]).toEqual([
      "/co-loading/v/sailings/s",
      "/co-loading?view=sailings&show=red&mine=0",
      "/co-loading?view=sailings&show=red&mine=1",
    ]);
    expect([toLookAtWords(1), toLookAtWords(2)]).toEqual(["1 sailing needs a look", "2 sailings need a look"]);
  });

  // The API decides what rings (lib/coLoadingToday redMarks), this side what is red on the board: as many marks on each, for every mix.
  it("rings for exactly what the board shows red", () => {
    const dates = [null, "2026-12-30", "2027-01-05"];
    const extras = [{}, { inHub: { missing: 2, of: 5 } }, { inHub: { missing: 0, of: 5 } }, { fill: over }, { toPutRight: 2, screening: { unscreened: 1, hits: 1 } }, { shortShipped: 1, notTold: 3, cancelled: 1, dangerous: 1 }];
    let red = 0;
    for (const stage of ["open", "closed", "departed", "arrived"])
      for (const cutoffDate of dates)
        for (const departureDate of dates)
          for (const extra of extras) {
            const s = sailing("x", { stage, cutoffDate, departureDate, direction: "import", ...extra });
            const marks = (stage === "departed" || stage === "arrived" ? waterAttention(s, TODAY) : sailingAttention(s, TODAY)).filter((f) => f.tone === "red");
            expect(redMarks(s as never, TODAY).length, JSON.stringify({ stage, cutoffDate, departureDate, ...extra, marks })).toBe(marks.length);
            red += marks.length;
          }
    expect(red).toBeGreaterThan(50);
  });
});

describe("cancelled sailings on the board (Council Outlay 19, K14)", () => {
  const gone = (id: string, serviceId: string, more = {}) => ({ id, serviceId, name: id, departureDate: null, cancelledAt: "2027-01-03T08:00:00Z", byName: "Eva", reason: "Blank", notTold: 2, ...more }) as unknown as interfaces.CancelledSailing;
  const withGone = { ...board, cancelledToTell: [gone("a", "imp"), gone("b", "exp", { notTold: 0, toPutRight: 1 })] };
  it("are shown with everything, under what needs a look, those with customers to tell under that count, and those to put right under the red marks", () => {
    expect([null, "look", "told", "red"].map((show) => cancelledShown(withGone, show as BoardShow | null).map((s) => s.id))).toEqual([["a", "b"], ["a", "b"], ["a"], ["b"]]);
    expect(todayCounts(withGone, TODAY).find((c) => c.key === "told")!.n).toBe(5);
    expect(scopedBoard(withGone, { direction: "export", mineOf: null } as never).cancelledToTell!.map((s) => s.id)).toEqual(["b"]);
    expect(withGone.cancelledToTell.map(cancelledToDo)).toEqual(["2 customers to tell", "1 to put right by hand"]);
  });
});
