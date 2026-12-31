import { describe, expect, it } from "vitest";
import type { PlannedContainer } from "../interfaces/interfaces";
import { fillFromPlan, planChanges, planProblem, samePlan } from "../lib/containerPlan";

const A = "0d5f0a43-52a1-4d0e-9a39-0c6f3b1f6a13";
const row = (over: Partial<PlannedContainer> = {}): PlannedContainer => ({ id: A, containerNumber: "", type: "40' HC", shipmentIds: [], emptyPickup: null, loadingDay: null, gateIn: null, tareKg: null, vgmKg: null, ...over });

describe("planProblem", () => {
  it("takes a container nothing is known of yet, and one with everything", () => {
    expect(planProblem([])).toBeNull();
    expect(planProblem([row({ type: "" }), row({ id: A.replace("0d", "1d"), emptyPickup: "2027-01-04", tareKg: 3900, vgmKg: 24350 })])).toBeNull();
  });

  it.each([
    [{ emptyPickup: "2027-02-30" }, "Container 1: Pick-up of the empty must be a day YYYY-MM-DD"],
    [{ gateIn: "" }, "Container 1: Gate-in must be a day YYYY-MM-DD"],
    [{ tareKg: 0 }, "Container 1: Tare must be whole kg"],
    [{ vgmKg: 24350.5 }, "Container 1: VGM must be whole kg"],
    [{ vgmKg: 200_000 }, "Container 1: VGM must be whole kg"],
    [{ tareKg: 3900, vgmKg: 3900 }, "Container 1: the VGM (3900 kg) must be more than the tare (3900 kg)"],
    [{ type: "x".repeat(41) }, "Container 1: the container type is too long"],
  ])("refuses %o", (over, said) => {
    expect(planProblem([row(over)])).toContain(said);
  });

  it("refuses the same row twice, an id that is none, and too many", () => {
    expect(planProblem([row(), row()])).toContain("twice");
    expect(planProblem([row({ id: "1" })])).toContain("not in it");
    expect(planProblem(Array.from({ length: 201 }, () => ({ ...row(), id: undefined })))).toContain("at most 200");
  });
});

describe("samePlan", () => {
  it("tells a change of any field and of the order, not of the order of the shipments", () => {
    const b = row({ id: A.replace("0d", "1d") });
    expect(samePlan([row({ shipmentIds: ["1", "2"] })], [row({ shipmentIds: ["2", "1"] })])).toBe(true);
    expect(samePlan([row(), b], [b, row()])).toBe(false);
    expect(samePlan([row()], [])).toBe(false);
    for (const over of [{ type: "20' DC" }, { containerNumber: "MSKU1234565" }, { shipmentIds: ["1"] }, { emptyPickup: "2027-01-04" }, { loadingDay: "2027-01-04" }, { gateIn: "2027-01-04" }, { tareKg: 1 }, { vgmKg: 1 }]) {
      expect(samePlan([row()], [row(over)])).toBe(false);
    }
  });
});

describe("planChanges", () => {
  it("writes a line for each container added, changed and taken out, and none for one that stayed", () => {
    const [b, c] = [row({ id: "b", type: "20' DC" }), row({ id: "c", containerNumber: "MSKU1234565" })];
    const names = new Map([["s1", "CZFCL00000001"]]);
    const now = { ...b, loadingDay: "2027-01-05", tareKg: 2300, shipmentIds: ["s1"] };
    expect(planChanges([row(), b, c], [row(), now, row({ id: "d", type: "" })], names)).toEqual([
      { field: "containerPlan", subject: "no. 2", oldValue: "20' DC", newValue: "20' DC · loading day 05.01.2027 · tare 2300 kg · CZFCL00000001" },
      { field: "containerPlan", subject: "no. 3", oldValue: null, newValue: "no type" },
      { field: "containerPlan", subject: "MSKU1234565", oldValue: "40' HC", newValue: null },
    ]);
  });
});

describe("fillFromPlan", () => {
  const JOBS = new Map([["a", "CZFCL00000001"], ["b", "CZFCL00000002"]]);
  const there = { containerNumber: "MSKU1234565", sealNumber: "", type: "", shipmentIds: [] as string[] };
  const typed = { sealNumber: " S9 ", type: "40' HC", shipmentIds: ["a"] };

  it("fills what is blank on the container that is there already", () => {
    expect(fillFromPlan(there, typed, JOBS)).toEqual({ line: { ...there, sealNumber: "S9", type: "40' HC", shipmentIds: ["a"] }, notWritten: [] });
  });

  it("keeps what the container has of its own, and says what was not written", () => {
    const own = { ...there, sealNumber: "OWN", type: "20' DC", shipmentIds: ["b"] };
    expect(fillFromPlan(own, typed, JOBS)).toEqual({
      line: null,
      notWritten: ["Seal Number: OWN, not S9", "Type: 20' DC, not 40' HC", "Shipments: CZFCL00000002, not CZFCL00000001"],
    });
    // One filled, the other kept.
    expect(fillFromPlan({ ...own, type: "" }, typed, JOBS)).toMatchObject({ line: { sealNumber: "OWN", type: "40' HC" }, notWritten: [expect.stringContaining("Seal"), expect.stringContaining("Shipments")] });
  });

  it("has nothing to say when the same is there, or nothing was typed", () => {
    expect(fillFromPlan({ ...there, sealNumber: "s9", type: "20' DC", shipmentIds: ["b", "a"] }, { ...typed, type: "20' GP" }, JOBS)).toEqual({ line: null, notWritten: [] });
    expect(fillFromPlan({ ...there, sealNumber: "OWN", type: "20' DC", shipmentIds: ["b"] }, { sealNumber: "", type: "", shipmentIds: [] }, JOBS)).toEqual({ line: null, notWritten: [] });
  });
});
