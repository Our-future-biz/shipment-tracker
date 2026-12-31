import { describe, expect, it } from "vitest";
import { CANCELLED_STATUS } from "@/lib/enums";
import { boxCargoOf, breakEvenMark, moveFillWords, putFillWords, linkedCargo, removedCountWords, fillAfterWords, movedCargo, fillOfBox, fillWords, fullWords, inlandWords, meterBar, meterScale, meterTone, meterWords, missingNote, noVolumeWords, containersWords, cutoffWarning, leftOutWords, notThisServiceWords, oddInBox, oddWarning, overfillWarning, plannerLimitNote, planningWords, removedReasonWords, roomUnknownWords, rowNotes, shareWords, sinceLinkedWords, specialCargoOf, usedOfLimit, waitingForBox, type BoxMeter, type BoxRow, type BoxUtilization } from "./boxUtilization";

const HC = { containerType: "40' HC", insideCbm: 76.4, planningCbm: 64.9, standardKg: 26200, heavyTestedKg: 28400, maxKg: 28400, inlandKg: null as number | null, planningPct: 85, containers: 1 };
const OT = { containerType: "40' OT", insideCbm: 67.3, planningCbm: 57.2, standardKg: 26600, heavyTestedKg: null, maxKg: 28550, inlandKg: null, planningPct: 85, containers: 1 };
const meter = (used: number, limit: number, max: number, state: BoxMeter["state"]): BoxMeter => ({ used, limit, max, pct: Math.floor((used / limit) * 100), free: Math.round((limit - used) * 1000) / 1000, state });
const row = (more: Partial<BoxRow> = {}): BoxRow => ({
  shipmentId: "s1",
  jobNumber: "CZLCL00000001",
  customer: "Alfa",
  status: "active",
  counted: true,
  colli: 1,
  weightKg: 1000,
  volumeCbm: 2,
  freightTons: 2,
  weightMissing: false,
  volumeMissing: false,
  weightSharePct: 3.8,
  volumeSharePct: 3.1,
  notStackable: false,
  dangerous: false,
  adr: [],
  outOfGauge: false,
  temperatureControlled: false,
  odd: null,
  implausible: false,
  ...more,
});
const box = (more: Partial<BoxUtilization> = {}): BoxUtilization => ({
  containerType: "40' HC",
  capacity: HC,
  volume: null,
  weight: null,
  fullPct: 0,
  limitedBy: null,
  totals: { shipments: 14, colli: 0, weightKg: 0, volumeCbm: 0, freightTons: 0 },
  missing: { weight: 0, volume: 0 },
  notCounted: 0,
  shortShipped: 0,
  rows: [],
  ...more,
});

describe("a meter in words", () => {
  it("says the room that is left", () => {
    const volume = meter(52.4, 64.9, 76.4, "room");
    expect(usedOfLimit("volume", volume)).toBe("52.4 of 64.9 cbm");
    expect(meterWords("volume", volume, HC)).toBe("Room for 12.5 cbm");
    expect(meterWords("weight", meter(0, 26200, 28400, "room"), HC)).toBe("Empty: room for 26,200 kg");
    expect(meterTone(volume)).toBe("indigo");
  });

  it("says nearly full, and full at the limit", () => {
    const weight = meter(24100, 26200, 28400, "nearly_full");
    expect(usedOfLimit("weight", weight)).toBe("24,100 of 26,200 kg");
    expect(meterWords("weight", weight, HC)).toBe("Nearly full: room for 2,100 kg");
    expect(meterWords("weight", meter(26200, 26200, 28400, "nearly_full"), HC)).toBe("Full");
    expect(meterTone(weight)).toBe("amber");
  });

  it("says by how much it is over, and what the box can still take", () => {
    expect(meterWords("volume", meter(66.1, 64.9, 76.4, "over"), HC)).toBe("Over the planning volume by 1.2 cbm. The box holds 76.4 cbm inside, so it may still load if the cargo stows well.");
    expect(meterWords("weight", meter(27000, 26200, 28400, "over"), HC)).toBe("Over the standard limit by 800 kg. A heavy-tested box takes up to 28,400 kg.");
    expect(meterWords("weight", meter(27000, 26600, 28550, "over"), OT)).toBe("Over the standard limit by 400 kg. Up to 28,550 kg needs the shipping line's confirmation.");
    expect(meterWords("volume", meter(80, 64.9, 76.4, "beyond"), HC)).toBe("Over the planning volume by 15.1 cbm: 3.6 cbm more than the box holds inside (76.4 cbm).");
    expect(meterWords("weight", meter(29000, 26200, 28400, "beyond"), HC)).toBe("Over the standard limit by 2,800 kg: 600 kg more than a 40' HC can take (28,400 kg).");
    expect(meterWords("weight", meter(29000, 24000, 28400, "beyond"), { ...HC, inlandKg: 24000 })).toBe("Over the inland weight by 5,000 kg: 600 kg more than a 40' HC can take (28,400 kg).");
    expect(meterTone(meter(80, 64.9, 76.4, "beyond"))).toBe("red");
  });

  it("says a hair over the limit with the decimals it takes, never as 0 over (CO31-1020)", () => {
    const volume = meter(64.915, 64.9, 76.4, "over");
    expect(usedOfLimit("volume", volume)).toBe("64.915 of 64.9 cbm");
    expect(meterWords("volume", volume, HC)).toMatch(/^Over the planning volume by 0\.015 cbm\./);
    const weight = meter(26200.4, 26200, 28400, "over");
    expect(usedOfLimit("weight", weight)).toBe("26,200.4 of 26,200 kg");
    expect(meterWords("weight", weight, HC)).toMatch(/^Over the standard limit by 0\.4 kg\./);
    // Within the limit nothing is said more precisely than before.
    expect(usedOfLimit("volume", meter(64.88, 64.9, 76.4, "nearly_full"))).toBe("64.9 of 64.9 cbm");
  });

  it("says the service's inland weight as a container's, with the sum for several (CO31-1817)", () => {
    expect(inlandWords(HC)).toBe("");
    expect(inlandWords({ ...HC, inlandKg: 20000 })).toBe("This service's inland weight of 20,000 kg is the weight limit.");
    expect(inlandWords({ ...HC, containers: 2, inlandKg: 40000 })).toBe("This service's inland weight of 20,000 kg a container is the weight limit: 40,000 kg for the 2 containers.");
    // One that has left goes by what it left with (owner's decision, 29 Dec 2026).
    expect(inlandWords({ ...HC, inlandKg: 20000, asItLeft: true })).toBe("The service's inland weight when this sailing left, 20,000 kg, was the weight limit.");
    expect(planningWords(HC)).toBe("A box is planned to 85% of its inside volume (Co-Loading, Settings).");
    expect(planningWords({ ...HC, asItLeft: true })).toBe("A box is planned to 85% of its inside volume (as it was when this sailing left).");
    expect(planningWords(null)).toBe("");
  });

  it("draws the bar to the most the box can take, with the limit as a mark", () => {
    const bar = meterBar(meter(52.4, 64.9, 76.4, "room"));
    expect(bar.filledPct).toBeCloseTo(68.59, 1);
    expect(bar.limitPct).toBeCloseTo(84.95, 1);
    expect(meterBar(meter(90, 64.9, 76.4, "beyond")).filledPct).toBe(100);
  });

  it("names the limit and the maximum under the bar", () => {
    expect(meterScale("volume", HC)).toBe("planning 64.9 (85%) · inside 76.4 cbm");
    expect(meterScale("weight", { ...HC, inlandKg: 24000 })).toBe("inland 24,000 · standard 26,200 · at most 28,400 kg");
    expect(meterWords("weight", meter(25000, 24000, 28400, "over"), { ...HC, inlandKg: 24000 })).toBe(
      "Over the inland weight by 1,000 kg. The box itself takes 26,200 kg, so the limit is the leg between the port and the hub.",
    );
    expect(meterScale("weight", HC)).toBe("standard 26,200 · heavy tested 28,400 kg");
    expect(meterScale("weight", OT)).toBe("standard 26,600 · at most 28,550 kg");
  });

  it("says why a type has no volume meter", () => {
    expect(noVolumeWords("40' HFR")).toBe("A flat rack has no walls: its volume is not measured.");
    expect(noVolumeWords("40' HRF")).toBe("No inside sizes are known for a 40' HRF yet: its volume is not measured.");
  });
});

describe("missing figures", () => {
  it("say nothing when every shipment has both", () => {
    expect(missingNote(box())).toBeNull();
  });

  it("say how many shipments lack a figure and what that does to the total", () => {
    expect(missingNote(box({ missing: { weight: 2, volume: 0 } }))).toBe("2 of 14 shipments have no weight: the box is heavier than shown.");
    expect(missingNote(box({ missing: { weight: 0, volume: 1 } }))).toBe("1 of 14 shipments has no volume: the box is fuller than shown.");
    expect(missingNote(box({ missing: { weight: 3, volume: 1 } }))).toBe("3 of 14 shipments have no weight and 1 has no volume: the box is fuller than shown.");
    expect(missingNote(box({ totals: { shipments: 1, colli: 0, weightKg: 0, volumeCbm: 0, freightTons: 0 }, missing: { weight: 1, volume: 0 } }))).toBe("1 of 1 shipment has no weight: the box is heavier than shown.");
  });

  it("say of a weight only some cargo lines have that it is not the full one", () => {
    expect(missingNote(box({ rows: [row({ weightMissing: true, weightKg: 1000 })], missing: { weight: 1, volume: 0 } }))).toBe("1 of 14 shipments has no full weight: the box is heavier than shown.");
  });
});

describe("a shipment's row", () => {
  it("gives its share by the measure it takes more of", () => {
    expect(shareWords(row({ weightSharePct: 24.4, volumeSharePct: 17.3 }))).toBe("24% of weight");
    expect(shareWords(row({ weightSharePct: 3.8, volumeSharePct: 14.8 }))).toBe("14% of volume");
    expect(shareWords(row({ weightSharePct: 36.2, volumeSharePct: null }))).toBe("36% of weight");
    expect(shareWords(row({ weightSharePct: 0.4, volumeSharePct: 0.2 }))).toBe("under 1% of weight");
    expect(shareWords(row({ weightSharePct: 0, volumeSharePct: 0 }))).toBeNull();
    expect(shareWords(row({ weightSharePct: null, volumeSharePct: null }))).toBeNull();
  });

  it("never rounds a share up to the whole box, and says over it as at least 101%, as the meters do", () => {
    expect(shareWords(row({ weightSharePct: 99.6, volumeSharePct: 10 }))).toBe("99% of weight");
    expect(shareWords(row({ weightSharePct: 100, volumeSharePct: 10 }))).toBe("100% of weight");
    expect(shareWords(row({ weightSharePct: 100.4, volumeSharePct: 10 }))).toBe("101% of weight");
    expect(shareWords(row({ weightSharePct: 10, volumeSharePct: 104.6 }))).toBe("105% of volume");
  });

  it("notes what is missing, what to check and what makes the cargo awkward", () => {
    expect(rowNotes(row())).toEqual([]);
    expect(rowNotes(row({ weightMissing: true })).map((n) => n.text)).toEqual(["Weight missing"]);
    expect(rowNotes(row({ weightMissing: true, volumeMissing: true })).map((n) => n.text)).toEqual(["Weight and volume missing"]);
    expect(rowNotes(row({ counted: false, weightMissing: true })).map((n) => n.text)).toEqual(["Cancelled: not counted"]);
    expect(rowNotes(row({ implausible: true, notStackable: true, dangerous: true, outOfGauge: true, temperatureControlled: true })).map((n) => n.text)).toEqual([
      "Check the figures",
      "Not stackable",
      "Dangerous goods",
      "Out of gauge",
      "Temperature controlled",
    ]);
  });
});

describe("how full the box is", () => {
  it("is the fuller meter's percentage, in words", () => {
    expect(fullWords(box({ fullPct: 92 }))).toBe("92% full");
    expect(fullWords(box({ fullPct: 100 }))).toBe("100% full");
    expect(fullWords(box({ fullPct: 104 }))).toBe("Over: 104%");
    expect(fullWords(box({ fullPct: null }))).toBe("—");
    expect(fullWords(box({ fullPct: 0, totals: { shipments: 0, colli: 0, weightKg: 0, volumeCbm: 0, freightTons: 0 } }))).toBe("Empty");
  });
});

describe("a box's fill in short", () => {
  const filled = box({
    volume: meter(52.34, 64.9, 76.4, "room"),
    weight: meter(24100, 26200, 28400, "nearly_full"),
    fullPct: 91,
    totals: { shipments: 5, colli: 212, weightKg: 24100, volumeCbm: 52.34, freightTons: 54.89 },
    rows: [row(), row({ weightMissing: true }), row({ counted: false, weightMissing: true, volumeMissing: true })],
  });

  it("is the same on the sailing's header as on the list", () => {
    expect(fillOfBox(filled)).toEqual({ volume: { pct: 80, state: "room" }, weight: { pct: 91, state: "nearly_full" }, fullPct: 91, shipments: 5, missing: 1 });
  });

  it("is said in one line", () => {
    expect(fillWords(fillOfBox(filled))).toBe("Volume 80%, weight 91% (nearly full) · 5 shipments · 1 without a figure");
    expect(fillWords({ volume: null, weight: { pct: 104, state: "over" }, fullPct: 104, shipments: 1, missing: 0 })).toBe("Weight 104% (over the limit) · 1 shipment");
    expect(fillWords({ volume: null, weight: null, fullPct: null, shipments: 0, missing: 0 })).toBe("No capacity known for this container type · 0 shipments");
  });

  it("warns before a link would overfill the box, and only then", () => {
    expect(overfillWarning(filled, { shipments: 1, weightKg: 2000, volumeCbm: 5 })).toBeNull();
    expect(overfillWarning(filled, { shipments: 0, weightKg: 0, volumeCbm: 0 })).toBeNull();
    expect(overfillWarning(filled, { shipments: 1, weightKg: 4200, volumeCbm: 5 })).toBe("Linking this shipment would bring the box's weight to 108% (over by 2,100 kg). You can still link it.");
    expect(overfillWarning(filled, { shipments: 3, weightKg: 4200, volumeCbm: 20 })).toBe(
      "Linking these 3 shipments would bring the box's volume to 111% (over by 7.4 cbm) and its weight to 108% (over by 2,100 kg). You can still link them.",
    );
    expect(overfillWarning(box(), { shipments: 2, weightKg: 99999, volumeCbm: 999 })).toBeNull();
    // Exactly up to the limit is not over it, whatever the floating point makes of the sum; a hair over it is (CO31-1020).
    const near = box({ volume: meter(45.2, 64.9, 76.4, "room") });
    expect(overfillWarning(near, { shipments: 1, weightKg: 0, volumeCbm: 19.7 })).toBeNull();
    expect(fillAfterWords(near, { shipments: 1, weightKg: 0, volumeCbm: 19.7 })).toBe("After the move: volume 100%");
    expect(overfillWarning(near, { shipments: 1, weightKg: 0, volumeCbm: 19.715 })).toBe("Linking this shipment would bring the box's volume to 101% (over by 0.015 cbm). You can still link it.");
  });

  it("says the same of a move, and how full the box is after one that fits", () => {
    expect(overfillWarning(filled, { shipments: 1, weightKg: 4200, volumeCbm: 5 }, "move")).toBe("Moving this shipment would bring the box's weight to 108% (over by 2,100 kg). You can still move it.");
    expect(fillAfterWords(filled, { shipments: 1, weightKg: 2100, volumeCbm: 0 })).toMatch(/^After the move: volume \d+%, weight 100%$/);
    expect(fillAfterWords(filled, { shipments: 0, weightKg: 0, volumeCbm: 0 })).toBeNull();
    // Nothing for a box not read, or read before its container type was changed.
    const one = { shipments: 1, weightKg: 2100, volumeCbm: 0 };
    expect(moveFillWords(filled, false, { containerType: filled.containerType }, one).after).toMatch(/^After the move: /);
    expect(moveFillWords(filled, false, { containerType: "another" }, one)).toEqual({ warning: null, after: null });
    expect(moveFillWords(null, false, { containerType: filled.containerType }, one)).toEqual({ warning: null, after: null });
    // Not read: said, so no warning is not taken for "it fits".
    expect(moveFillWords(null, true, { containerType: filled.containerType }, one)).toEqual({ warning: roomUnknownWords(null, true), after: null });
    expect(moveFillWords(null, true, undefined, one)).toEqual({ warning: null, after: null });
  });

  it("says of a sailing picked in Put on a sailing what Link shipments says", () => {
    const one = { shipments: 1, weightKg: 4200, volumeCbm: 5 };
    const there = { containerType: filled.containerType };
    expect(putFillWords(filled, false, there, one)).toBe(overfillWarning(filled, one));
    expect(putFillWords(filled, false, there, { ...one, weightKg: 1 })).toBeNull();
    expect(putFillWords(filled, false, { containerType: "another" }, one)).toBeNull();
    expect(putFillWords(null, true, there, one)).toBe(roomUnknownWords(null, true));
    expect(putFillWords(null, false, there, one)).toBeNull();
    // No sailing picked yet.
    expect(putFillWords(null, true, undefined, one)).toBeNull();
  });

  it("counts for the link's warning only the ticked ones the box is for", () => {
    const cargo = (weightKg: number, odd: string | null = null) => ({ weightKg, volumeCbm: 2, odd });
    expect(linkedCargo([cargo(1000), cargo(99999, "Air Freight"), cargo(500)])).toEqual({ shipments: 2, weightKg: 1500, volumeCbm: 4 });
    expect(overfillWarning(filled, linkedCargo([cargo(99999, "Air Freight")]))).toBeNull();
  });

  it("says that a full history gives the last ones only", () => {
    expect(removedCountWords(3)).toBe("(3)");
    expect(removedCountWords(200)).toBe("(the last 200)");
  });

  it("moves what its rows count: a cancelled shipment brings nothing", () => {
    expect(movedCargo([row({ weightKg: 1000, volumeCbm: 2 }), row({ weightKg: 500, volumeCbm: 1 }), row({ counted: false })])).toEqual({ shipments: 2, weightKg: 1500, volumeCbm: 3 });
  });

  it("counts a shipment to link as the box will: its Dimensions lines first, then its typed totals", () => {
    const lines = [{ pieces: "4", lengthCm: "120", widthCm: "100", heightCm: "150", weightPerPcKg: "800", packageType: "Pallet(s)", stackable: "" }];
    // Its cargo only in its lines, no typed totals: 3,200 kg and 7.2 cbm, not nothing.
    const onlyLines = boxCargoOf({ cargoDimensions: lines, pcs: "", totalWeightTons: "", totalVolumeCbm: "" });
    expect(onlyLines).toEqual({ colli: 4, weightKg: 3200, volumeCbm: 7.2 });
    // 24,100 kg in the box and 3,200 kg more: over the 26,200 kg limit, which typed totals alone (none) never said.
    expect(overfillWarning(filled, { shipments: 1, weightKg: onlyLines.weightKg, volumeCbm: onlyLines.volumeCbm })).toBe(
      "Linking this shipment would bring the box's weight to 104% (over by 1,100 kg). You can still link it.",
    );
    // The lines win over a typed total that says otherwise; typed totals, a decimal comma too, stand in where there are no lines.
    expect(boxCargoOf({ cargoDimensions: lines, pcs: "4", totalWeightTons: "5", totalVolumeCbm: "3" }).weightKg).toBe(3200);
    expect(boxCargoOf({ cargoDimensions: [], pcs: "2", totalWeightTons: "2,5", totalVolumeCbm: "4,5" })).toEqual({ colli: 2, weightKg: 2500, volumeCbm: 4.5 });
  });

  it("counts a figure the shipment has only on its containers from them, and never both (CO31-1525)", () => {
    const containers = [
      { id: "a", packages: "4", grossWeight: "1200", volume: "3.5" },
      { id: "b", packages: "2", grossWeight: "800", volume: "1.5" },
    ];
    const none = { cargoDimensions: [], pcs: "", totalWeightTons: "", totalVolumeCbm: "" };
    expect(boxCargoOf({ ...none, containers })).toEqual({ colli: 6, weightKg: 2000, volumeCbm: 5 });
    expect(boxCargoOf({ ...none, totalWeightTons: "2.5", containers })).toEqual({ colli: 6, weightKg: 2500, volumeCbm: 5 });
    // An air job's container rows say nothing of its cargo.
    expect(boxCargoOf({ ...none, containers, freightMode: "Air Freight" })).toEqual({ colli: 0, weightKg: 0, volumeCbm: 0 });
  });
});

describe("a shipment of another kind than the box is for", () => {
  it("follows the server's rule", () => {
    expect(oddInBox("sea_lcl", { freightMode: "Sea Freight", loadType: "Consolidation" })).toBeNull();
    expect(oddInBox("sea_lcl", { freightMode: null, loadType: undefined })).toBeNull();
    expect(oddInBox("sea_lcl", { freightMode: "Air Freight", loadType: "Consolidation" })).toBe("Air Freight");
    expect(oddInBox("sea_lcl", { freightMode: "Sea Freight", loadType: "Full Load" })).toBe("Full Load");
    expect(oddInBox("sea_lcl", { freightMode: "Sea Freight", loadType: "Project Shipment" })).toBe("Project Shipment");
    expect(oddInBox("sea_fcl", { freightMode: "Sea Freight", loadType: "Full Load" })).toBeNull();
    expect(oddInBox("air", { freightMode: "Sea Freight", loadType: "" })).toBe("Sea Freight");
    expect(oddInBox("road", { freightMode: "Road Freight", loadType: "Full Load" })).toBeNull();
    // Read trimmed and in any case, as the server reads them.
    expect(oddInBox("sea_lcl", { freightMode: " sea freight ", loadType: "consolidation" })).toBeNull();
    expect(oddInBox("sea_lcl", { freightMode: "SEA FREIGHT", loadType: " full load" })).toBe("Full Load");
    // A shipment going the other way than the box (the server's otherDirection).
    expect(oddInBox("sea_lcl", { freightMode: "Sea Freight", tradeDirection: "Export" }, "import")).toBe("Export");
    expect(oddInBox("sea_lcl", { freightMode: "Sea Freight", tradeDirection: " import " }, "Export")).toBe("Import");
    expect(oddInBox("sea_lcl", { freightMode: "Sea Freight", tradeDirection: "Import" }, "import")).toBeNull();
    expect(oddInBox("sea_lcl", { freightMode: "Sea Freight", tradeDirection: "Cross Trade" }, "import")).toBeNull();
    expect(oddInBox("sea_lcl", { freightMode: "Sea Freight", tradeDirection: "Export" }, null)).toBeNull();
    expect(oddInBox("sea_lcl", { freightMode: "Air Freight", tradeDirection: "Export" }, "import")).toBe("Air Freight");
  });

  it("is not among the shipments waiting for a box, nor is a cancelled one", () => {
    const waiting = [
      { id: "lcl", status: "Booking Confirmed", freightMode: "Sea Freight", loadType: "Consolidation" },
      { id: "cancelled", status: CANCELLED_STATUS, freightMode: "Sea Freight", loadType: "Consolidation" },
      { id: "air", status: "Booking Confirmed", freightMode: "Air Freight", loadType: "Consolidation" },
      { id: "fcl", status: "Booking Confirmed", freightMode: "Sea Freight", loadType: "Full Load" },
      { id: "bare", status: null, freightMode: null, loadType: null },
    ];
    expect(waitingForBox(waiting, "sea_lcl").map((s) => s.id)).toEqual(["lcl", "bare"]);
    // A full load waits for a box of a service that takes full loads.
    expect(waitingForBox(waiting, "sea_fcl").map((s) => s.id)).toEqual(["lcl", "fcl", "bare"]);
    expect(waitingForBox([], "sea_lcl")).toEqual([]);
  });

  it("is remarked on in its row, and is not linked", () => {
    expect(rowNotes(row({ odd: "Air Freight" })).map((n) => n.text)).toEqual(["Air Freight: not what this box is for"]);
    expect(oddWarning([])).toBeNull();
    expect(oddWarning(["Full Load"])).toBe("This shipment is Full Load: not what this box is for. Untick it to link the others.");
    expect(oddWarning(["Full Load", "Air Freight", "Full Load"])).toBe("3 of these shipments are not what this box is for (Full Load, Air Freight). Untick them to link the others.");
  });

  it("says why a shipment was taken off a sailing", () => {
    expect(removedReasonWords({ reason: "removed" })).toBe("Removed by hand");
    expect(removedReasonWords({ reason: "shipment_deleted" })).toBe("The shipment was deleted");
    expect(removedReasonWords({ reason: "" })).toBe("Not recorded");
    expect(removedReasonWords({ reason: "moved", movedTo: "WEEK 52", note: "Box full" })).toBe("Moved to WEEK 52: Box full");
    expect(removedReasonWords({ reason: "moved", movedTo: "", note: "" })).toBe("Moved to another sailing");
  });
});

describe("several containers and the cut-off", () => {
  it("names a sailing's containers", () => {
    expect(containersWords({ containerType: "40' HC", containerCount: 1 })).toBe("40' HC");
    expect(containersWords({ containerType: "40' HC", containerCount: 2 })).toBe("2 × 40' HC");
    expect(containersWords({ containerType: "20' DC" })).toBe("20' DC");
  });

  it("speaks of boxes when the sailing has more than one", () => {
    const two = { ...HC, containers: 2, insideCbm: 152.8, planningCbm: 129.8, standardKg: 52400, heavyTestedKg: 56800, maxKg: 56800 };
    expect(meterWords("volume", meter(131, 129.8, 152.8, "over"), two)).toBe("Over the planning volume by 1.2 cbm. The boxes hold 152.8 cbm inside, so it may still load if the cargo stows well.");
    expect(meterWords("weight", meter(53000, 52400, 56800, "over"), two)).toBe("Over the standard limit by 600 kg. Heavy-tested boxes take up to 56,800 kg.");
    expect(meterWords("weight", meter(57000, 52400, 56800, "beyond"), two)).toBe("Over the standard limit by 4,600 kg: 200 kg more than 2 × 40' HC can take (56,800 kg).");
  });

  it("remarks on linking after the cut-off, not on the day or before", () => {
    expect(cutoffWarning("2026-11-20", "2026-11-23", "20.11.2026")).toBe("The cut-off of this sailing was 20.11.2026. You can still link shipments.");
    expect(cutoffWarning("2026-11-23", "2026-11-23", "23.11.2026")).toBeNull();
    expect(cutoffWarning("2026-11-30", "2026-11-23", "30.11.2026")).toBeNull();
    expect(cutoffWarning(null, "2026-11-23", "")).toBeNull();
  });
});

describe("the break-even mark on a meter", () => {
  it("stands at the break-even share of what is loaded", () => {
    const mark = breakEvenMark("volume", meter(48, 64.9, 76.4, "room"), 0.5)!;
    expect(mark.onBar).toBe(true);
    expect(mark.pct).toBeCloseTo((24 / 76.4) * 100, 5);
    expect(mark.words).toBe("Break-even at 24 cbm: reached, with the same mix of cargo");
  });
  it("says when it is still ahead, and when the box cannot take it", () => {
    expect(breakEvenMark("volume", meter(40, 64.9, 76.4, "room"), 1.5)!.words).toBe("Break-even at 60 cbm, with the same mix of cargo");
    const beyond = breakEvenMark("volume", meter(40, 64.9, 76.4, "room"), 2.5)!;
    expect(beyond).toMatchObject({ onBar: false, pct: 100, words: "Break-even at 100 cbm: more than the box takes, with the same mix of cargo" });
  });
  it("is not drawn without a break-even or on an empty meter", () => {
    expect(breakEvenMark("volume", meter(40, 64.9, 76.4, "room"), null)).toBeNull();
    expect(breakEvenMark("weight", meter(0, 26200, 28400, "room"), 0.5)).toBeNull();
  });
});

describe("the dangerous and special cargo of a box (Council Outlay 14, A11)", () => {
  it("is nothing for a box of plain cargo", () => {
    expect(specialCargoOf(box({ rows: [row(), row({ shipmentId: "s2" })] }))).toBeNull();
  });

  it("lists the dangerous shipments with what their lines name, and counts the rest; a cancelled one is left out", () => {
    const special = specialCargoOf(
      box({
        rows: [
          row({ dangerous: true, adr: ["UN 1263 · class 3"] }),
          row({ shipmentId: "s2", jobNumber: "CZLCL00000002", dangerous: true, adr: [], notStackable: true }),
          row({ shipmentId: "s3", outOfGauge: true, temperatureControlled: true }),
          row({ shipmentId: "s4", counted: false, dangerous: true, adr: ["class 8"] }),
        ],
      }),
    );
    expect(special).toMatchObject({ classes: ["3"], mixedClasses: false, unnamed: 1, notStackable: 1, outOfGauge: 1, temperatureControlled: 1 });
    expect(special!.dangerous.map((d) => [d.jobNumber, d.adr])).toEqual([["CZLCL00000001", ["UN 1263 · class 3"]], ["CZLCL00000002", []]]);
  });

  it("says when two or more classes share the box", () => {
    const special = specialCargoOf(box({ rows: [row({ dangerous: true, adr: ["UN 1263 · class 3"] }), row({ shipmentId: "s2", dangerous: true, adr: ["UN 1789 · class 8", "UN 1993 · class 3"] })] }));
    expect(special).toMatchObject({ classes: ["3", "8"], mixedClasses: true, unnamed: 0 });
  });
});

describe("a box's special cargo and a Short-shipped shipment (owner's decision, 29 Dec 2026)", () => {
  it("leaves it out: it is not in the box", () => {
    expect(specialCargoOf(box({ rows: [row({ dangerous: true, loadState: "short_shipped" }), row({ shipmentId: "s2", outOfGauge: true, loadState: "short_shipped" })] }))).toBeNull();
  });
});

describe("a 40' flat rack above what the Loading Planner loads (owner's decision, 29 Dec 2026)", () => {
  const rack = (weightKg: number, containerType = "40' FR", containers = 1) => {
    const base = box();
    return box({ containerType, capacity: { ...base.capacity!, containerType, containers }, totals: { ...base.totals, weightKg } });
  };
  it("is warned about over the planner's limit, times the containers, and at it not", () => {
    expect(plannerLimitNote(rack(33500))).toBeNull();
    expect(plannerLimitNote(rack(33501))).toBe(`33,501 kg is more than the Loading Planner loads on a 40' FR (33,500 kg): "Plan this box" will not fit it all. The meter counts by the rack's own limit; check with the carrier before you book.`);
    expect(plannerLimitNote(rack(60000, "40' HFR", 2))).toBeNull();
    expect(plannerLimitNote(rack(70000, "40' HFR", 2))).toContain("on 2 × 40' HFR (67,000 kg)");
  });
  it("is not said of a 20' rack nor of any other box: there both go by the same limit", () => {
    for (const type of ["20' FR", "40' HC"]) expect(plannerLimitNote(rack(99999, type))).toBeNull();
  });
});

describe("a linked shipment that no longer matches the sailing's service", () => {
  const service = { serviceName: "ISHA", mode: "sea_lcl", direction: "import" };
  const fits = { serviceName: " isha ", freightMode: "Sea Freight", loadType: "Consolidation", tradeDirection: "Import" };

  it("is remarked on when its Service Name or its kind is another, and not while it matches as linking reads it", () => {
    expect(notThisServiceWords(fits, service)).toBeNull();
    expect(notThisServiceWords({ ...fits, serviceName: "Domestic" }, service)).toBe(
      'It no longer matches this sailing\'s service: its Service Name is "Domestic", not "ISHA". It stays linked and counts in the box: correct the shipment, or take it off the sailing.',
    );
    expect(notThisServiceWords({ ...fits, serviceName: "", loadType: "Full Load" }, service)).toContain('its Service Name is empty, not "ISHA", and it is Full Load, which this box is not for.');
    expect(notThisServiceWords({ ...fits, tradeDirection: "Export" }, service)).toContain("it is Export, which this box is not for");
  });
});

describe("the room of a box that is not read", () => {
  it("is said not to be known while it is read and when it could not be", () => {
    expect(roomUnknownWords(null, false)).toBe("The box is still being read, so whether these shipments fit cannot be checked yet.");
    expect(roomUnknownWords(null, true)).toBe("How full the box is could not be read, so whether these shipments fit cannot be checked.");
    expect(roomUnknownWords({} as BoxUtilization, true)).toBeNull();
  });
});

describe("cargo changed since linked (Council Outlay 14, C4)", () => {
  it("says the change in words, as the server's alert does", () => {
    expect(sinceLinkedWords({ weightKg: 350, volumeCbm: 2.4 })).toBe("+2.4 cbm, +350 kg since linked");
    expect(sinceLinkedWords({ weightKg: 0, volumeCbm: -1.25 })).toBe("−1.25 cbm since linked");
    expect(sinceLinkedWords(null)).toBe("");
    expect(sinceLinkedWords(undefined)).toBe("");
  });
});

describe("a Short-shipped shipment on the box's screens (owner's decision, 31 Dec 2026)", () => {
  it("is marked not counted, with no word of a figure it lacks", () => {
    expect(rowNotes(row({ loadState: "short_shipped", weightMissing: true })).map((n) => n.text)).toEqual(["Short-shipped: not counted"]);
    expect(rowNotes(row({ counted: false, loadState: "short_shipped" })).map((n) => n.text)).toEqual(["Cancelled: not counted"]);
  });

  it("is said beside the cancelled ones the totals leave out", () => {
    expect(leftOutWords({ notCounted: 0, shortShipped: 0 })).toBe("");
    expect(leftOutWords({ notCounted: 1, shortShipped: 2 })).toBe("1 cancelled, 2 Short-shipped, not counted");
  });

  it("still brings its cargo to the sailing it is moved to", () => {
    expect(movedCargo([row({ loadState: "short_shipped" })])).toEqual({ shipments: 1, weightKg: 1000, volumeCbm: 2 });
  });
});
