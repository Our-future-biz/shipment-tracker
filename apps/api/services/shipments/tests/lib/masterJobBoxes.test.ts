import { describe, expect, it } from "vitest";
import { boxFreeTime, boxMilestone, eventsOfBox, everyBoxHas, freeTimeText, movedFreeTime, orderRefusal, sameFreeTime, type BoxEvent } from "../../lib/masterJobBoxes";
import { mayStrike } from "../../lib/trackingEvents";

const BOX = "MSKU1234565";
const OTHER = "TGHU7654329";
const sea = { tradeDirection: "Import", freightMode: "Sea Freight" };
let n = 0;
const event = (shipmentId: string, occurredOn: string, over: Partial<BoxEvent> = {}): BoxEvent => ({
  id: `e${++n}`, shipmentId, containerNumber: BOX, kind: "discharged", occurredOn, source: "user", recordedById: "u1", effect: "none", createdAt: new Date(n * 1000), ...over,
});
const a = { id: "a", jobNumber: "CZLCL1", containerCount: 1 };
const b = { id: "b", jobNumber: "CZLCL2", containerCount: 2 };
const milestone = (events: BoxEvent[], houses = [a, b]) => boxMilestone("discharged", BOX, houses, events, (id) => (id === "u1" ? "Eva" : ""), sea);

describe("the free time of a number typed again on another row (K-11j)", () => {
  const row = (id: string, containerNumber: string, freeTimeDays: number | null = null) => ({ id, containerNumber, freeTimeDays, freeTimeFrom: "discharge", lastFreeDay: null });
  const had = row("one", BOX, 7);

  it("goes with the number, off the row left without one or gone", () => {
    expect(movedFreeTime([had], [row("one", "", 7), row("two", BOX)])).toEqual([{ from: had, to: "two", clear: "one" }]);
    expect(movedFreeTime([had], [row("two", BOX)])).toEqual([{ from: had, to: "two", clear: null }]);
  });

  it("stays on a row that has a number, and is not written over another free time", () => {
    expect(movedFreeTime([had], [had, row("two", "")])).toEqual([]);
    expect(movedFreeTime([had, row("two", OTHER)], [row("one", OTHER, 7), row("two", BOX)])).toEqual([]);
    expect(movedFreeTime([had], [row("one", "", 7), row("two", BOX, 5)])).toEqual([]);
  });
});

describe("a container's milestone, read from its shipments", () => {
  it("is none while no shipment has it", () => {
    expect(milestone([])).toMatchObject({ label: "Discharged", day: "", by: "", differs: [] });
  });

  it("names the shipments that say otherwise, one with none too", () => {
    expect(milestone([event("a", "2026-12-10")])).toMatchObject({ day: "2026-12-10", by: "Eva", differs: [{ jobNumber: "CZLCL2", day: "" }] });
    expect(milestone([event("a", "2026-12-12"), event("b", "2026-12-10")])).toMatchObject({ day: "2026-12-10", differs: [{ jobNumber: "CZLCL1", day: "2026-12-12" }] });
  });

  it("goes by what the master job recorded before an earlier day of one shipment", () => {
    expect(milestone([event("a", "2026-12-12", { source: "master_job" }), event("b", "2026-12-10")])).toMatchObject({ day: "2026-12-12", differs: [{ jobNumber: "CZLCL2", day: "2026-12-10" }] });
  });

  it("reads an event of no container for each, another container's for none, and no proposed or dismissed one", () => {
    expect(milestone([event("b", "2026-12-10", { containerNumber: "" })], [b])).toMatchObject({ day: "2026-12-10", differs: [] });
    expect(milestone([event("b", "2026-12-10", { containerNumber: OTHER })], [b]).day).toBe("");
    expect(milestone([event("a", "2026-12-10", { effect: "dismissed" }), event("a", "2026-12-11", { effect: "proposed" })], [a]).day).toBe("");
  });

  it("changes a shipment's event of no container only when it has this one container", () => {
    const events = [event("a", "2026-12-10", { containerNumber: "" }), event("b", "2026-12-10", { containerNumber: "" })];
    expect(eventsOfBox(a, events, "discharged", BOX)).toHaveLength(1);
    expect(eventsOfBox(b, events, "discharged", BOX)).toHaveLength(0);
  });
});

describe("a container's one free time", () => {
  const row = (jobNumber: string, freeTimeDays: number | null, lastFreeDay: string | null = null, freeTimeFrom = "discharge") => ({ jobNumber, freeTimeDays, freeTimeFrom, lastFreeDay });

  it("is the day the carrier stated before a count, the shortest first", () => {
    expect(boxFreeTime([row("A", 5), row("B", 10, "2026-12-20")])).toEqual({ freeTime: { freeTimeDays: 10, freeTimeFrom: "discharge", lastFreeDayStated: "2026-12-20" }, differs: ["A"] });
    expect(boxFreeTime([row("A", 14), row("B", 7)])).toMatchObject({ freeTime: { freeTimeDays: 7 }, differs: ["A"] });
    expect(boxFreeTime([row("A", null), row("B", 0)])).toMatchObject({ freeTime: { freeTimeDays: 0 }, differs: ["A"] });
  });

  it("is not known when no shipment has one", () => {
    expect(boxFreeTime([row("A", null), row("B", null, null, "gate_out")])).toEqual({ freeTime: { freeTimeDays: null, freeTimeFrom: "discharge", lastFreeDayStated: "" }, differs: [] });
  });

  it("differs by what it counts from only when it counts", () => {
    const f = { freeTimeDays: 7, freeTimeFrom: "discharge", lastFreeDayStated: "" };
    expect(sameFreeTime(f, { ...f, freeTimeFrom: "gate_out" })).toBe(false);
    expect(sameFreeTime({ ...f, freeTimeDays: null }, { ...f, freeTimeDays: null, freeTimeFrom: "gate_out" })).toBe(true);
    expect(freeTimeText({ freeTimeDays: 7, freeTimeFrom: "gate_out", lastFreeDay: "2026-12-20" })).toBe("7 d from leaving the terminal, carrier's date 2026-12-20");
  });
});

describe("the order of a container's milestones", () => {
  it("is refused when a day is before one that comes first, or after one that comes later", () => {
    expect(orderRefusal("terminal_out", "2026-12-09", { discharged: "2026-12-10" }, BOX, sea)).toMatch(/Left the terminal .* can't be before Discharged/);
    expect(orderRefusal("discharged", "2026-12-21", { empty_returned: "2026-12-20" }, BOX, sea)).toMatch(/can't be after Empty returned/);
    expect(orderRefusal("terminal_out", "2026-12-10", { discharged: "2026-12-10", empty_returned: "2026-12-10" }, BOX, sea)).toBeNull();
  });
});

describe("a shipment's tick", () => {
  it("is true once each of its containers has it, or an event of the whole shipment", () => {
    expect(everyBoxHas([BOX, OTHER], [event("b", "2026-12-10")], "b", "discharged")).toBe(false);
    expect(everyBoxHas([BOX, OTHER], [event("b", "2026-12-10"), event("b", "2026-12-11", { containerNumber: OTHER })], "b", "discharged")).toBe(true);
    expect(everyBoxHas([BOX, OTHER], [event("b", "2026-12-10", { containerNumber: "" })], "b", "discharged")).toBe(true);
    expect(everyBoxHas([], [], "b", "discharged")).toBe(false);
  });
});

describe("what is struck on the shipment", () => {
  it("is a person's event and a container's milestone of its master job, not a date the master job carries", () => {
    expect(mayStrike({ source: "user", containerNumber: "", effect: "applied" })).toBe(true);
    expect(mayStrike({ source: "master_job", containerNumber: BOX, effect: "none" })).toBe(true);
    expect(mayStrike({ source: "master_job", containerNumber: "", effect: "applied" })).toBe(false);
    expect(mayStrike({ source: "warehouse", containerNumber: BOX, effect: "none" })).toBe(false);
  });
});
