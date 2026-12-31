import { describe, expect, it } from "vitest";
import type { interfaces } from "@/lib/api/client";
import { bookedTypes, keptOwnWords, planChanged, planInput, planMoved, planRow, planRowHints, planRowProblem, planRowsOf, plansContainers, withNumbers } from "./containerPlan";

const saved = (over: Partial<interfaces.PlannedContainer> = {}): interfaces.PlannedContainer => ({ id: "a", containerNumber: "", type: "40' HC", shipmentIds: ["s1"], emptyPickup: "2027-01-04", loadingDay: null, gateIn: null, tareKg: 3900, vgmKg: null, ...over });
const LINKED = new Set(["s1", "s2"]);

describe("the plan as it is typed", () => {
  it("is what was read until something is typed, and goes back as it came", () => {
    const base = [saved()];
    expect(planInput(planRowsOf(base))).toEqual([{ id: "a", type: "40' HC", shipmentIds: ["s1"], emptyPickup: "2027-01-04", loadingDay: null, gateIn: null, tareKg: 3900, vgmKg: null }]);
    expect(planChanged(planRowsOf(base), base, LINKED)).toBe(false);
    expect(planChanged([{ ...planRowsOf(base)[0]!, vgm: "24350" }], base, LINKED)).toBe(true);
    expect(planChanged([...planRowsOf(base), planRow()], base, LINKED)).toBe(true);
    expect(planInput([planRow("20' DC")])).toEqual([{ type: "20' DC", shipmentIds: [], emptyPickup: null, loadingDay: null, gateIn: null, tareKg: null, vgmKg: null }]);
  });

  it("was not changed by a colleague when only a number came or a shipment left", () => {
    const base = [saved({ shipmentIds: ["s1", "gone"] })];
    const now = [saved({ containerNumber: "MSKU1234565" })];
    expect(planMoved(base, now, LINKED)).toBe(false);
    expect(withNumbers([{ ...planRowsOf(base)[0]!, tare: "4000" }, planRow()], now).map((r) => [r.containerNumber, r.tare])).toEqual([["MSKU1234565", "4000"], ["", ""]]);
    expect(planMoved(base, [saved({ tareKg: 1 })], LINKED)).toBe(true);
    expect(planMoved(base, [], LINKED)).toBe(true);
  });

  it("refuses a VGM not above the tare, and points at days out of order and a gate-in after the closing", () => {
    expect([planRowProblem({ tare: "3900", vgm: "3900" }) !== "", planRowProblem({ tare: "3900", vgm: "" }), planRowProblem({ tare: "3900", vgm: "24350" })]).toEqual([true, "", ""]);
    const days = { emptyPickup: "2027-01-06", loadingDay: null, gateIn: "2027-01-05" };
    expect(planRowHints(days, { closingDate: "2027-01-04" })).toEqual(["Gate-in is before pick-up of empty", "Gate-in is after the closing date 04.01.2027"]);
    expect(planRowHints({ ...days, gateIn: "2027-01-06" }, { closingDate: "2027-01-06" })).toEqual([]);
    expect(planRowHints({ emptyPickup: null, loadingDay: null, gateIn: null }, { closingDate: null })).toEqual([]);
  });
});

describe("the booked containers", () => {
  it("are read from Equipment, or not at all", () => {
    expect(bookedTypes("2 x 40' HC, 1 x 20' GP")).toEqual(["40' HC", "40' HC", "20' DC"]);
    expect(bookedTypes("1x40hc")).toEqual(["40' HC"]);
    for (const text of ["", "40' HC", "2 x 40' HC, something", "2 x 40' ZZ", "999 x 40' HC"]) expect(bookedTypes(text)).toEqual([]);
  });
});

describe("which master jobs are asked for a plan", () => {
  it("are those we load, not by air", () => {
    const asked = (tradeDirection: string, freightMode: string) => plansContainers({ tradeDirection, freightMode });
    expect([asked("Export", "Sea Freight"), asked("", ""), asked("Export", "Rail Freight"), asked("Import", "Sea Freight"), asked("Export", "Air Freight")]).toEqual([true, true, true, false, false]);
  });
});

describe("a number of a container that was there already", () => {
  it("says what the container keeps, and what was not written there", () => {
    expect(keptOwnWords("MSKU1234565", ["Seal Number: OWN, not S9", "Shipments: CZFCL2, not CZFCL1"])).toBe(
      "MSKU1234565 was in Container Details already and keeps what it has there. Seal Number: OWN, not S9. Shipments: CZFCL2, not CZFCL1. Correct it there if it is wrong.",
    );
  });
});
