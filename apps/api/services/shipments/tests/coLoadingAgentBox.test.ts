import { describe, expect, it } from "vitest";
import type { AgentBoxDetails, PlannedContainer } from "../interfaces/interfaces";
import { boxCopy, boxDetailsWords, boxLacks, checkBoxDetails, correctionProblem, correctionWords } from "../lib/coLoadingAgentBox";

// The rules of what a handling agent gives of the box it closed (Council Outlay 18, step 6).

const [ONE, TWO, THREE] = ["MSKU6119029", "CSQU3054383", "TGHU1234567"];
const box = (containerNumber = "", sealNumber = "", tareKg: number | null = null, vgmKg: number | null = null) => ({ containerNumber, sealNumber, tareKg, vgmKg });
const details = (containers = [box(ONE, "S1")], more: Partial<AgentBoxDetails> = {}): AgentBoxDetails => ({ masterBolNumber: "", bookingNumber: "", stuffingDate: null, containers, ...more });
const TODAY = "2026-12-31";
const error = (d: AgentBoxDetails, boxes = 1) => (checkBoxDetails(d, boxes, TODAY) as { error?: string }).error;

describe("the details as the agent gives them", () => {
  it("are kept tidy, with empty lines left out; nothing at all is allowed", () => {
    expect(checkBoxDetails(details([box("msku 611902-9", "  S  1 "), box()], { masterBolNumber: " MAEU 1 " }), 2, TODAY)).toEqual({ details: details([box(ONE, "S 1")], { masterBolNumber: "MAEU 1" }) });
    expect(checkBoxDetails(details([]), 1, TODAY)).toEqual({ details: details([]) });
    expect(error(details([box("", "S1")]))).toBeUndefined();
  });

  it("are refused in words", () => {
    expect(error(details([box("MSKU61190")]))).toMatch(/4 letters and 7 digits/);
    expect(error(details([box("MSKU6119028")]))).toMatch(/last digit does not fit/);
    expect(error(details([box(ONE), box(ONE)]), 2)).toMatch(/given twice/);
    expect(error(details([box(ONE), box(TWO)]))).toBe("This sailing has 1 container: you gave 2.");
    expect(error(details([box(ONE, "", 2200, 2200)]))).toMatch(/more than the tare/);
    expect(error(details([box(ONE, "", 2200.5)]))).toMatch(/whole kg/);
    expect(error(details([box(ONE, "", null, 100_001)]))).toMatch(/whole kg/);
    expect(error(details([], { stuffingDate: "2027-01-01" }))).toMatch(/future/);
    expect(error(details([], { stuffingDate: "2026-02-30" }))).toMatch(/as a day/);
    expect(error(details([], { bookingNumber: "x".repeat(61) }))).toMatch(/60 characters/);
  });

  it("are kept in the record as what changed only", () => {
    const was = details([box(ONE, "S1", 2200)]);
    expect(boxDetailsWords(null, details([box(ONE, "S1")], { stuffingDate: "2026-12-30" }))).toBe("Box details: MSKU6119029, seal S1; stuffed 30.12.2026");
    expect(boxDetailsWords(was, was)).toBe("");
    expect(boxDetailsWords(was, details([box(TWO, "S2")]))).toBe("Box details: CSQU3054383, seal S2; MSKU6119029 taken off");
  });
});

describe("what the box lacks to depart", () => {
  it("is a number and a seal for every container, a seal read from either side", () => {
    expect(boxLacks(1, [], [])).toBe("the container number and the seal");
    expect(boxLacks(1, [box(ONE)], [])).toBe(`the seal of ${ONE}`);
    expect(boxLacks(1, [], [box(ONE)])).toBe(`the seal of ${ONE}`);
    expect(boxLacks(1, [box(ONE)], [box(ONE, "S1")])).toBe("");
    expect(boxLacks(2, [box(ONE, "S1")], [])).toBe("the number and the seal of 1 of 2 containers");
    expect(boxLacks(2, [box(ONE, "S1")], [box(ONE, "S1"), box(TWO, "S2")])).toBe("");
    // A number the agent corrected does not count beside the wrong one on the Master Job.
    expect(boxLacks(2, [box(ONE, "S1")], [box(TWO, "S2")])).not.toBe("");
  });
});

describe("the copy to the Master Job", () => {
  const line = (containerNumber: string, sealNumber = "", shipmentIds: string[] = ["a"]) => ({ id: `id-${containerNumber}`, containerNumber, sealNumber, type: "40' HC", shipmentIds });
  const plan = (id: string, more: Partial<PlannedContainer> = {}): PlannedContainer => ({ id, containerNumber: "", type: "20' DV", shipmentIds: ["p"], emptyPickup: null, loadingDay: null, gateIn: null, tareKg: null, vgmKg: null, ...more });
  const job = (more: object = {}) => ({ masterBolNumber: "", bookingNumber: "", containers: [], plan: [], ...more });
  const single = { containerType: "40' HC", containerCount: 1 };

  it("adds the only container with every shipment in the box, and its weights to the plan", () => {
    const copy = boxCopy(details([box(ONE, "S1", 2200, 18000)], { stuffingDate: "2026-12-30", masterBolNumber: "MAEU1" }), job(), single, ["a", "b"]);
    expect(copy.containers).toEqual([{ containerNumber: ONE, sealNumber: "S1", type: "40' HC", shipmentIds: ["a", "b"] }]);
    expect(copy.plan).toEqual([{ rowId: null, containerNumber: ONE, type: "40' HC", tareKg: 2200, vgmKg: 18000, loadingDay: "2026-12-30" }]);
    expect(copy.fields).toEqual({ masterBolNumber: "MAEU1" });
    expect(copy.changes.map((c) => c.field)).toEqual([`container:${ONE}`, `seal:${ONE}`, `tare:${ONE}`, `vgm:${ONE}`, `loadingDay:${ONE}`, "masterBolNumber"]);
  });

  it("changes nothing the Master Job has already, nor what the agent left empty", () => {
    const has = job({ masterBolNumber: "maeu1", containers: [line(ONE, "S1")], plan: [plan("p1", { containerNumber: ONE, tareKg: 2200 })] });
    expect(boxCopy(details([box(ONE, "", 2200)], { masterBolNumber: "MAEU1" }), has, single, ["a"])).toEqual({ changes: [], fields: {}, containers: null, renamed: [], plan: [] });
  });

  it("corrects the number of the container there when there is no room for another, keeping its shipments", () => {
    const copy = boxCopy(details([box(ONE, "S1")]), job({ containers: [line(TWO, "S0")] }), single, ["a"]);
    expect(copy.renamed).toEqual([{ from: TWO, to: ONE }]);
    expect(copy.containers).toEqual([{ ...line(TWO), containerNumber: ONE, sealNumber: "S1" }]);
  });

  it("only fills what is empty once the agent corrected the box: what was put right is not written over", () => {
    const given = details([box(ONE, "S1", 2200, 18000)], { masterBolNumber: "OLD", bookingNumber: "B1" });
    const fixed = job({ masterBolNumber: "NEW", containers: [line(ONE, "S2")], plan: [plan("p1", { containerNumber: ONE, vgmKg: 18500 })] });
    expect(boxCopy(given, fixed, single, ["a"], true).changes.map((c) => c.field)).toEqual([`tare:${ONE}`, "bookingNumber"]);
    // The number itself was put right.
    expect(boxCopy(given, job({ masterBolNumber: "NEW", bookingNumber: "B2", containers: [line(TWO)] }), single, ["a"], true)).toEqual({ changes: [], fields: {}, containers: null, renamed: [], plan: [] });
  });

  it("takes a planned container first, with its type and shipments, and guesses no shipments among several", () => {
    const copy = boxCopy(details([box(ONE, "S1"), box(THREE, "S3")]), job({ containers: [line(TWO)], plan: [plan("p1")] }), { containerType: "40' HC", containerCount: 3 }, ["a", "b"]);
    expect(copy.containers!.slice(1)).toEqual([
      { containerNumber: ONE, sealNumber: "S1", type: "20' DV", shipmentIds: ["p"] },
      { containerNumber: THREE, sealNumber: "S3", type: "40' HC", shipmentIds: [] },
    ]);
    expect(copy.plan).toEqual([{ rowId: "p1", containerNumber: ONE, type: "20' DV" }]);
    expect(copy.containers![0]).toEqual(line(TWO));
  });
});

describe("a correction", () => {
  it("says what it is about and what is different", () => {
    expect(correctionProblem("seal", "It is S2")).toBeNull();
    expect(correctionProblem("toString", "x")).toMatch(/Pick/);
    expect(correctionProblem("seal", "  ")).toMatch(/Say what/);
    expect(correctionProblem("other", "x".repeat(501))).toMatch(/500/);
    expect(correctionWords("seal", "It is S2.")).toBe("Seal changed. It is S2");
  });
});
