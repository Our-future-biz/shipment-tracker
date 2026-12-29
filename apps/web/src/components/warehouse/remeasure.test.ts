import { describe, expect, it } from "vitest";
import { diffText, differs, figuresCompared, figuresDiffer, noFigures } from "./RemeasureCompare";
import type { CargoDimensionLine } from "@/lib/cargo";
import {
  ALREADY_ACCEPTED,
  alreadyAccepted,
  figuresText,
  readRemeasuredLines,
  remeasureBar,
  remeasureVerdict,
  remeasuredFigures,
  roundedFigures,
  sameRemeasuredLines,
  shipmentCargoFigures,
  tidyNumber,
  unmeasuredReason,
} from "./remeasuredLines";

// CZAIR00000094: Cargo Details 5 × 120×80×150 cm, 170 kg; the warehouse 5 × 140×220×225 cm, 50 kg each.
const saved = JSON.stringify([{ pieces: "5", lengthCm: "140", widthCm: "220", heightCm: "225", weightPerPcKg: "50" }]);
const ship = { colli: 5, weightKg: 170, volumeCbm: 7.2 };

describe("readRemeasuredLines", () => {
  it("reads the saved lines with pieces", () => {
    expect(readRemeasuredLines(saved)).toEqual([{ pieces: "5", lengthCm: "140", widthCm: "220", heightCm: "225", weightPerPcKg: "50" }]);
    expect(readRemeasuredLines(JSON.stringify([{ pieces: "", lengthCm: "1" }, { pieces: 2, lengthCm: 10 }]))).toEqual([
      { pieces: "2", lengthCm: "10", widthCm: "", heightCm: "", weightPerPcKg: "" },
    ]);
  });

  it("reads nothing from text that is not a list", () => {
    expect(readRemeasuredLines(undefined)).toEqual([]);
    expect(readRemeasuredLines("{")).toEqual([]);
    expect(readRemeasuredLines('{"a":1}')).toEqual([]);
    expect(readRemeasuredLines("[null, 3]")).toEqual([]);
  });
});

describe("unmeasuredReason", () => {
  const full = { pieces: "5", lengthCm: "140", widthCm: "220", heightCm: "225", weightPerPcKg: "50" };
  const rule = "the warehouse must measure weight and sizes of every line before it can be accepted";

  it("lets lines measured in full be accepted, lines without pieces needing no figures", () => {
    expect(unmeasuredReason(saved)).toBeNull();
    expect(unmeasuredReason(JSON.stringify([{ pieces: "", lengthCm: "1" }, { ...full, weightPerPcKg: "1,5" }]))).toBeNull();
    expect(unmeasuredReason(undefined)).toBeNull();
  });

  it("names the first line with pieces that lacks its weight or a size, numbered as in the warehouse's list", () => {
    expect(unmeasuredReason(JSON.stringify([full, { ...full, weightPerPcKg: "" }]))).toBe(`Remeasured line 2 has no kg per piece: ${rule}`);
    expect(unmeasuredReason(JSON.stringify([{ pieces: "" }, { pieces: 3, lengthCm: "0", weightPerPcKg: 10 }]))).toBe(`Remeasured line 2 has no length, width or height: ${rule}`);
    expect(unmeasuredReason(JSON.stringify([{ pieces: "3" }]))).toBe(`Remeasured line 1 has no kg per piece, length, width or height: ${rule}`);
  });
});

describe("remeasureVerdict", () => {
  const rule = "the warehouse must measure weight and sizes of every line before it can be accepted";

  it("says nothing matches while a line is not measured in full, even with the same colli (S23-087)", () => {
    const bare = JSON.stringify([{ pieces: "5", lengthCm: "125", widthCm: "80" }]);
    const why = unmeasuredReason(bare);
    expect(why).toBe(`Remeasured line 1 has no kg per piece or height: ${rule}`);
    expect(remeasureVerdict({ colli: 5, weightKg: 0, volumeCbm: 0 }, remeasuredFigures(readRemeasuredLines(bare)), why)).toBe("unmeasured");
  });

  it("tells a difference, a match and nothing to compare apart", () => {
    const re = remeasuredFigures(readRemeasuredLines(saved));
    expect(remeasureVerdict(ship, re, null)).toBe("differs");
    expect(remeasureVerdict(re, re, null)).toBe("matches");
    expect(remeasureVerdict({ colli: 0, weightKg: 0, volumeCbm: 0 }, { colli: 0, weightKg: 0, volumeCbm: 0 }, null)).toBeNull();
  });
});

describe("remeasuredFigures", () => {
  it("adds pieces, kg and m³, a decimal comma read as a point", () => {
    expect(remeasuredFigures(readRemeasuredLines(saved))).toEqual({ colli: 5, weightKg: 250, volumeCbm: 34.65 });
    expect(remeasuredFigures(readRemeasuredLines(JSON.stringify([{ pieces: "2", lengthCm: "50,5", widthCm: "100", heightCm: "100", weightPerPcKg: "1,25" }])))).toEqual({
      colli: 2,
      weightKg: 2.5,
      volumeCbm: 1.01,
    });
  });
});

describe("the comparison", () => {
  it("marks a difference where both figures are known, and where only the remeasurement has one", () => {
    const re = remeasuredFigures(readRemeasuredLines(saved));
    expect(figuresDiffer(ship, re)).toBe(true);
    expect(figuresDiffer(ship, { ...ship })).toBe(false);
    // Mock test council Y9: a shipment with no figures, or 1,000 kg and no volume against 4.8 m³.
    expect(figuresDiffer({ colli: 0, weightKg: 0, volumeCbm: 0 }, re)).toBe(true);
    expect(figuresDiffer({ colli: 5, weightKg: 1000, volumeCbm: 0 }, { colli: 5, weightKg: 1000, volumeCbm: 4.8 })).toBe(true);
    // A figure only the shipment has is none: the warehouse did not measure it.
    expect(differs(4.8, 0)).toBe(false);
    expect(figuresCompared({ colli: 0, weightKg: 0, volumeCbm: 0 }, re)).toBe(false);
    expect(noFigures({ colli: 0, weightKg: 0, volumeCbm: 0 })).toBe(true);
    expect(noFigures(ship)).toBe(false);
    expect(figuresCompared(ship, re)).toBe(true);
  });

  // The shipment's Warehouse tab compares its own totals with the shipment's lines by
  // this same rule: before, it compared only figures known on both sides, so lines with pieces and
  // weight but no sizes against a remeasured 2.4 m³ read "All values match".
  it("is the rule the shipment's Warehouse tab marks a difference by, whose lines may lack a volume", () => {
    const lines = { colli: 4, weightKg: 800, volumeCbm: 0 };
    expect(figuresDiffer(lines, { colli: 4, weightKg: 800, volumeCbm: 2.4 })).toBe(true);
    expect(differs(lines.volumeCbm, 2.4)).toBe(true);
    // Its raw totals are summed in floating point: within 0.001 is the same figure.
    expect(figuresDiffer({ colli: 3, weightKg: 0.3, volumeCbm: 0 }, { colli: 3, weightKg: 0.1 + 0.2, volumeCbm: 0 })).toBe(false);
  });

  it("writes the difference with its sign", () => {
    expect(diffText(250, 170, 1)).toBe("+80.0");
    expect(diffText(34.65, 7.2, 3)).toBe("+27.450");
    expect(diffText(5775, 1200, 1)).toBe("+4,575.0");
    expect(diffText(4, 5, 0)).toBe("−1");
    expect(diffText(5, 5, 0)).toBe("0");
    expect(diffText(0, 5, 0)).toBe("—");
    // All new to the shipment.
    expect(diffText(4.8, 0, 3)).toBe("+4.800");
    expect(diffText(7.2004, 7.2, 3)).toBe("0");
    expect(diffText(7.2016, 7.2, 3)).toBe("+0.002");
  });

  it("says the figures in a line", () => {
    expect(figuresText({ colli: 5, weightKg: 250, volumeCbm: 34.65 })).toBe("5 colli · 250.0 kg · 34.650 CBM");
    expect(figuresText({ colli: 0, weightKg: 0, volumeCbm: 0 })).toBe("— colli · — kg · — CBM");
  });
});

const dim = (over: Partial<CargoDimensionLine> = {}): CargoDimensionLine => ({
  containerId: "c1",
  pieces: "4",
  lengthCm: "120",
  widthCm: "80",
  heightCm: "150",
  weightPerPcKg: "34",
  volumePerPcM3: "",
  packageType: "Pallet(s)",
  stackable: "",
  ...over,
});

// Council findings X10 and N1: both sides rounded alike, a figure the lines lack from the shipment's totals.
describe("the shipment's figures the remeasurement is held against", () => {
  it("round the lines' totals as the remeasured ones: 7 × 13.25 kg is the 92.8 kg accepted", () => {
    const seven = { pieces: "7", lengthCm: "100", widthCm: "100", heightCm: "100", weightPerPcKg: "13.25" };
    const ours = shipmentCargoFigures({ cargoDimensions: [dim(seven)] });
    expect(ours).toEqual({ colli: 7, weightKg: 92.8, volumeCbm: 7 });
    expect(figuresDiffer(ours, remeasuredFigures(readRemeasuredLines(JSON.stringify([seven]))))).toBe(false);
  });

  it("take a figure the lines lack from Pcs, Total Weight or Total Volume, so a heavier remeasurement differs", () => {
    const ours = shipmentCargoFigures({ cargoDimensions: [dim({ pieces: "2", weightPerPcKg: "" })], pcs: "2", totalWeightTons: "0.45", totalVolumeCbm: "" });
    expect(ours).toEqual({ colli: 2, weightKg: 450, volumeCbm: 2.88 });
    expect(figuresDiffer(ours, { colli: 2, weightKg: 600, volumeCbm: 2.88 })).toBe(true);
    expect(roundedFigures({ colli: 1, weightKg: 92.75, volumeCbm: 1.23449 })).toEqual({ colli: 1, weightKg: 92.8, volumeCbm: 1.234 });
  });

  // Review: one line weighed, one not - their 600 kg is not the cargo's; Total Weight's 1.2 t is.
  it("take Total Weight and Total Volume when any line with pieces lacks the figure, as the server does", () => {
    const partly = [dim({ pieces: "1", weightPerPcKg: "600", heightCm: "100" }), dim({ pieces: "1", lengthCm: "", widthCm: "", heightCm: "", weightPerPcKg: "" })];
    const ours = shipmentCargoFigures({ cargoDimensions: partly, pcs: "2", totalWeightTons: "1.2", totalVolumeCbm: "2.5" });
    expect(ours).toEqual({ colli: 2, weightKg: 1200, volumeCbm: 2.5 });
    expect(figuresDiffer(ours, { colli: 2, weightKg: 1200, volumeCbm: 2.5 })).toBe(false);
    // Nothing typed to fill in with: the lines' part is all there is.
    expect(shipmentCargoFigures({ cargoDimensions: partly })).toEqual({ colli: 2, weightKg: 600, volumeCbm: 0.96 });
  });

  // SHP-0831: the container says 1,200 kg, one line of two is weighed (600 kg), no Total Weight is typed.
  it("are the containers' Gross Weight and volume after the typed totals, when every container says it", () => {
    const partly = [
      dim({ pieces: "1", lengthCm: "100", widthCm: "100", heightCm: "100", weightPerPcKg: "600" }),
      dim({ pieces: "1", lengthCm: "", widthCm: "", heightCm: "", weightPerPcKg: "" }),
    ];
    const box = { id: "c1", grossWeight: "1200", volume: "2" };
    const job = { pcs: "", totalWeightTons: null, totalVolumeCbm: null, freightMode: "Sea Freight", cargoDimensions: partly, containers: [box] };
    expect(shipmentCargoFigures(job)).toEqual({ colli: 2, weightKg: 1200, volumeCbm: 2 });
    expect(shipmentCargoFigures({ ...job, containers: [box, { ...box, id: "c2", grossWeight: "300" }] }).weightKg).toBe(1500);
    // The typed Total Weight goes first; a container without a figure, or an air job's, says nothing.
    expect(shipmentCargoFigures({ ...job, totalWeightTons: "1.1" }).weightKg).toBe(1100);
    expect(shipmentCargoFigures({ ...job, containers: [box, { id: "c2", grossWeight: "", volume: "" }] })).toEqual({ colli: 2, weightKg: 600, volumeCbm: 1 });
    expect(shipmentCargoFigures({ ...job, freightMode: "Air Freight" }).weightKg).toBe(600);
    // Every line weighed: the lines are the cargo's.
    expect(shipmentCargoFigures({ ...job, cargoDimensions: [partly[0]!] }).weightKg).toBe(600);
  });

  // SH31-1498: 18,000 kg of the whole box stood as the weight of one shipment's 10 colli.
  it("are not a sea consolidation's container, which is the master's box", () => {
    const line = dim({ pieces: "10", lengthCm: "120", widthCm: "80", heightCm: "130", weightPerPcKg: "" });
    const job = { freightMode: "Sea Freight", tradeDirection: "Import", loadType: "Consolidation", cargoDimensions: [line], containers: [{ id: "c1", grossWeight: "18000", volume: "60" }] };
    expect(shipmentCargoFigures(job)).toEqual({ colli: 10, weightKg: 0, volumeCbm: 12.48 });
    expect(shipmentCargoFigures({ ...job, cargoDimensions: [dim({ pieces: "10", lengthCm: "", widthCm: "", heightCm: "" })] }).volumeCbm).toBe(0);
    expect(shipmentCargoFigures({ ...job, totalWeightTons: "1.6" }).weightKg).toBe(1600);
    // A Full Load's container is its own, and a road consolidation has no master's box.
    expect(shipmentCargoFigures({ ...job, loadType: "Full Load" }).weightKg).toBe(18000);
    expect(shipmentCargoFigures({ ...job, freightMode: "Road Freight" }).weightKg).toBe(18000);
  });
});

// Council finding m7: "120." and ".5" are numbers here as on the server.
describe("a figure typed with a point at its end or start", () => {
  it("is tidied for saving, and Accept is ready for it as the server is", () => {
    expect(tidyNumber("120.")).toBe("120");
    expect(tidyNumber(".5")).toBe("0.5");
    expect(tidyNumber(" 1,5 ")).toBe("1.5");
    expect(tidyNumber("abc")).toBe("abc");
    expect(unmeasuredReason(JSON.stringify([{ pieces: "5", lengthCm: "120.", widthCm: ".5", heightCm: "10", weightPerPcKg: "2" }]))).toBeNull();
  });

  it("refuses what the server refuses, in its words", () => {
    expect(unmeasuredReason(JSON.stringify([{ pieces: "5", lengthCm: "1.2.3", widthCm: "1", heightCm: "1", weightPerPcKg: "1" }]))).toBe("Remeasured line 1: length is not a number");
    expect(unmeasuredReason(JSON.stringify([{ pieces: "1.5", lengthCm: "1", widthCm: "1", heightCm: "1", weightPerPcKg: "1" }]))).toBe("Remeasured line 1: Qty must be a whole number");
  });
});

// Council finding m8: the lines the last acceptance accepted are not accepted again - since 22 Nov (Accept only
// records), whatever Cargo Details holds.
describe("alreadyAccepted", () => {
  it("is so while the warehouse's saved lines are the ones last accepted, also saved another way", () => {
    expect(alreadyAccepted(saved, saved)).toBe(true);
    expect(alreadyAccepted(JSON.stringify([{ weightPerPcKg: "50", pieces: " 5", lengthCm: "140", widthCm: "220", heightCm: "225" }]), saved)).toBe(true);
  });

  it("is not with no acceptance, or once the warehouse saved other lines", () => {
    expect(alreadyAccepted(null, saved)).toBe(false);
    expect(alreadyAccepted(JSON.stringify([{ pieces: "6", lengthCm: "1", widthCm: "1", heightCm: "1", weightPerPcKg: "1" }]), saved)).toBe(false);
  });
});

// Council finding m8: the lines the last acceptance accepted are not accepted again.
describe("sameRemeasuredLines", () => {
  it("finds the same lines however they were saved", () => {
    expect(sameRemeasuredLines(saved, JSON.stringify([{ weightPerPcKg: "50", pieces: " 5", lengthCm: "140.", widthCm: "220", heightCm: "225" }]))).toBe(true);
    expect(sameRemeasuredLines(saved, JSON.stringify([{ pieces: "6", lengthCm: "140", widthCm: "220", heightCm: "225", weightPerPcKg: "50" }]))).toBe(false);
    expect(sameRemeasuredLines("", saved)).toBe(false);
    expect(ALREADY_ACCEPTED).toBe("These remeasured lines were already accepted: the warehouse has saved nothing new since");
  });
});

// Review of system-23: Accept only records, so after it the shipment's figures still differ - the Warehouse tab
// said "Remeasured values differ" with Inform Again as if nothing was done, and an Inform Again of the lines
// already accepted raised a warning nobody could clear. Their acceptance is said instead.
describe("remeasureBar", () => {
  const re = remeasuredFigures(readRemeasuredLines(saved));
  const none = { colli: 0, weightKg: 0, volumeCbm: 0 };
  const bar = (over: Partial<Parameters<typeof remeasureBar>[0]> = {}) => remeasureBar({ ship, re, saved, unsaved: false, acceptedLines: null, ...over });

  it("offers Inform Operations while the remeasured figures differ and these lines were not accepted", () => {
    expect(bar()).toBe("differs");
    expect(bar({ acceptedLines: JSON.stringify([{ pieces: "6", lengthCm: "1", widthCm: "1", heightCm: "1", weightPerPcKg: "1" }]) })).toBe("differs");
  });

  it("says the lines were accepted when the warehouse's saved lines are the ones last accepted", () => {
    expect(bar({ acceptedLines: saved })).toBe("accepted");
    expect(bar({ acceptedLines: JSON.stringify([{ weightPerPcKg: "50", pieces: " 5", lengthCm: "140.", widthCm: "220", heightCm: "225" }]) })).toBe("accepted");
  });

  it("is a difference again while the lines on screen are not saved: they are not the ones accepted", () => {
    expect(bar({ acceptedLines: saved, unsaved: true })).toBe("differs");
  });

  it("says they match when they do, and nothing while nothing was remeasured", () => {
    expect(bar({ re: ship, acceptedLines: saved })).toBe("matches");
    expect(bar({ re: none })).toBeNull();
    // All new to a shipment with no figures: a difference, never a match.
    expect(bar({ ship: none })).toBe("differs");
  });
});
