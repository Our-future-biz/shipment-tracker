import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import {
  chargeChanged,
  chargeKindOf,
  declaredFigures,
  differenceText,
  dimensionFigures,
  dimensionFiguresFilled,
  dimensionFiguresPartial,
  informedCharge,
  informedTolerance,
  remeasureNotice,
  remeasureVerdict,
  shipmentFiguresFor,
  toleranceOf,
  withinTolerance,
} from "../lib/remeasureNotice";

const users = [
  { id: "u1", email: "lukas@ourfuture.biz", displayName: "Lukáš" },
  { id: "u2", email: "marek@ourfuture.biz", displayName: "" },
  { id: "u3", email: "martin@ourfuture.biz", displayName: "Martin" },
];
const shipment = { colli: 20, weightKg: 3000, volumeCbm: 10 };
const remeasured = { colli: 11, weightKg: 2750, volumeCbm: 31.68 };

describe("dimensionFiguresPartial", () => {
  const line = (weightPerPcKg: string, heightCm = "100", pieces = "2") => ({ pieces, lengthCm: "100", widthCm: "100", heightCm, weightPerPcKg, volumePerPcM3: "" });
  const cargo = (cargoDimensions: ReturnType<typeof line>[], more = {}) => ({ pcs: "", totalWeightTons: null, totalVolumeCbm: null, cargoDimensions, ...more });

  it("names the figure a line lacks, unless a typed total says the whole", () => {
    expect(dimensionFiguresPartial(cargo([line("500"), line("")]))).toEqual({ weight: true, volume: false });
    expect(dimensionFiguresPartial(cargo([line("500"), line("500", "")]))).toEqual({ weight: false, volume: true });
    expect(dimensionFiguresPartial(cargo([line("500"), line("")], { totalWeightTons: "1.5" }))).toEqual({ weight: false, volume: false });
    expect(dimensionFiguresPartial(cargo([line("500"), line("500")]))).toEqual({ weight: false, volume: false });
    // An empty line has no cargo to miss.
    expect(dimensionFiguresPartial(cargo([line("500"), line("", "", "")]))).toEqual({ weight: false, volume: false });
  });
});

describe("remeasureNotice", () => {
  it("says the cargo was remeasured, both sets of figures, and tags Person in Charge and Holiday Cover", () => {
    const n = remeasureNotice({ personInCharge: "lukas@ourfuture.biz", holidayCover: "Marek@OurFuture.biz" }, users, shipment, remeasured);
    expect(n.message).toBe(
      [
        "Cargo has been remeasured by the warehouse.",
        "Shipment values: 20 colli · 3,000.0 kg · 10.000 CBM",
        "Remeasured values: 11 colli · 2,750.0 kg · 31.680 CBM",
        "Difference: colli −9 · weight −250.0 kg · volume +21.680 CBM",
        "@Lukáš @marek@ourfuture.biz",
      ].join("\n"),
    );
    expect(n.tagged.map((u) => u.id)).toEqual(["u1", "u2"]);
  });

  // Owl Council 2, S5: in a remeasure dispute the customer was the last to know - Sales was not told.
  it("tags the Sales Person too when the figures differ; a match is only for the shipment's own people", () => {
    const people = { personInCharge: "lukas@ourfuture.biz", holidayCover: "", salesPerson: "martin@ourfuture.biz" };
    const differs = remeasureNotice(people, users, shipment, remeasured);
    expect(differs.tagged.map((u) => u.id)).toEqual(["u1", "u3"]);
    expect(differs.message.split("\n").at(-1)).toBe("@Lukáš @Martin");
    expect(remeasureNotice(people, users, shipment, shipment).tagged.map((u) => u.id)).toEqual(["u1"]);
    // Named as Person in Charge too: tagged once.
    expect(remeasureNotice({ ...people, salesPerson: "lukas@ourfuture.biz" }, users, shipment, remeasured).tagged.map((u) => u.id)).toEqual(["u1"]);
  });

  it("tags someone named in both fields once", () => {
    expect(remeasureNotice({ personInCharge: "lukas@ourfuture.biz", holidayCover: "lukas@ourfuture.biz" }, users, shipment, remeasured).tagged.map((u) => u.id)).toEqual(["u1"]);
  });

  it("tags nobody for empty fields or people who are no users, and still writes the message - with the note", () => {
    const n = remeasureNotice({ personInCharge: "", holidayCover: "someone@else.com" }, users, shipment, { colli: 0, weightKg: 0, volumeCbm: 0 }, "  pallets re-wrapped ");
    expect(n.tagged).toEqual([]);
    expect(n.message).toBe(
      [
        "Cargo has been remeasured by the warehouse.",
        "Shipment values: 20 colli · 3,000.0 kg · 10.000 CBM",
        "Remeasured values: — colli · — kg · — CBM",
        "Note: pallets re-wrapped",
      ].join("\n"),
    );
  });

  it("reads who from a value carrying a stamp's date", () => {
    expect(remeasureNotice({ personInCharge: "martin@ourfuture.biz — 26. 10. 2026 14:03:05" }, users, shipment, remeasured).tagged.map((u) => u.id)).toEqual(["u3"]);
  });
});

describe("the shipment's figures", () => {
  const dims = [
    { pieces: "20", lengthCm: "", widthCm: "", heightCm: "", weightPerPcKg: "150", volumePerPcM3: "0.5" },
    { pieces: "2", lengthCm: "120", widthCm: "80", heightCm: "100", weightPerPcKg: "250", volumePerPcM3: "" },
  ];

  it("adds up the cargo dimension lines: a piece's volume from its sizes, else its typed m³", () => {
    expect(dimensionFigures(dims)).toEqual({ colli: 22, weightKg: 3500, volumeCbm: 11.92 });
    expect(dimensionFigures([])).toEqual({ colli: 0, weightKg: 0, volumeCbm: 0 });
  });

  it("takes what the shipment declares, the lines filling in a missing figure", () => {
    expect(declaredFigures({ pcs: "1,250", totalWeightTons: "4.2", totalVolumeCbm: "12", cargoDimensions: dims })).toEqual({ colli: 1250, weightKg: 4200, volumeCbm: 12 });
    expect(declaredFigures({ pcs: "", totalWeightTons: "", totalVolumeCbm: null, cargoDimensions: dims })).toEqual({ colli: 22, weightKg: 3500, volumeCbm: 11.92 });
  });
});

describe("how the remeasured figures stand to the shipment's", () => {
  // CZLCL00000052: 1 piece, 300 kg, 0.960 CBM declared; the warehouse found 500 kg, 6.292 CBM.
  const declared = { colli: 1, weightKg: 300, volumeCbm: 0.96 };
  const found = { colli: 1, weightKg: 500, volumeCbm: 6.292 };

  it("differs when a figure known on both sides is more or less, and says by how much", () => {
    expect(remeasureVerdict(declared, found)).toBe("differs");
    expect(differenceText(declared, found)).toBe("weight +200.0 kg · volume +5.332 CBM");
    expect(differenceText(found, declared)).toBe("weight −200.0 kg · volume −5.332 CBM");
    expect(remeasureVerdict(declared, { ...declared, colli: 2 })).toBe("differs");
  });

  it("matches when every figure known on both sides is the same, to 0.001", () => {
    expect(remeasureVerdict(declared, { ...declared })).toBe("matches");
    expect(remeasureVerdict(declared, { ...declared, volumeCbm: 0.9605 })).toBe("matches");
    expect(remeasureVerdict(declared, { colli: 1, weightKg: 0, volumeCbm: 0 })).toBe("matches");
    expect(differenceText(declared, { ...declared })).toBe("");
  });

  it("is unknown when no figure is known on both sides and nothing new changes the charge", () => {
    expect(remeasureVerdict(declared, { colli: 0, weightKg: 0, volumeCbm: 0 })).toBe("unknown");
    // A Full Load charged per container, the shipment with no figures at all.
    expect(remeasureVerdict({ colli: 0, weightKg: 0, volumeCbm: 0 }, found, "container")).toBe("unknown");
  });

  // Mock test council Y9: CZ job of 5 pcs and 1,000 kg with no volume; the warehouse measured 4.8 m³.
  describe("a figure only the remeasurement has", () => {
    const ship = { colli: 5, weightKg: 1000, volumeCbm: 0 };
    const re = { colli: 5, weightKg: 1000, volumeCbm: 4.8 };

    it("differs when it changes W/M (1.000 → 4.800) - an Alert - and says what it adds", () => {
      expect(remeasureVerdict(ship, re, "wm")).toBe("differs");
      expect(differenceText(ship, re)).toBe("volume +4.800 CBM");
      expect(remeasureNotice({}, [], ship, re, "", "wm").message).toContain("Difference: volume +4.800 CBM");
    });

    it("differs on an air job when it changes the chargeable weight, and matches when the gross weight still rules", () => {
      // 4.8 m³ is 800 kg volumetric: 1,000 kg stays chargeable.
      expect(remeasureVerdict(ship, re, "air")).toBe("matches");
      expect(remeasureNotice({}, [], ship, re, "", "air").message).toContain("New: volume +4.800 CBM - the shipment values had none; the charge stays the same.");
      expect(remeasureVerdict(ship, { ...re, volumeCbm: 7.2 }, "air")).toBe("differs");
    });

    it("is no difference on a Full Load charged per container, and either charge counts when the job's is not known", () => {
      expect(remeasureVerdict(ship, re, "container")).toBe("matches");
      expect(remeasureVerdict(ship, re)).toBe("differs");
      expect(chargeChanged(ship, { ...re, volumeCbm: 0.5 })).toBe(false);
    });

    it("differs on a shipment with no figures at all, whatever it is charged by", () => {
      const none = { colli: 0, weightKg: 0, volumeCbm: 0 };
      expect(remeasureVerdict(none, found, "wm")).toBe("differs");
      expect(remeasureVerdict(none, found, "air")).toBe("differs");
      expect(remeasureVerdict(none, found)).toBe("differs");
    });

    it("from Warehouse, counts when it moves the charge by more than the tolerance", () => {
      expect(remeasureVerdict(ship, re, "wm")).toBe("differs");
      expect(remeasureVerdict(ship, { ...re, volumeCbm: 1.04 }, "wm")).toBe("matches");
    });
  });

  it("knows what a job is charged by: rail Full Load per container as sea Full Load (P18)", () => {
    expect(chargeKindOf("Air Freight", "Full Load")).toBe("air");
    expect(chargeKindOf("Sea Freight", "Full Load")).toBe("container");
    expect(chargeKindOf(" rail freight ", "full load")).toBe("container");
    expect(chargeKindOf("Sea Freight", "Part Load")).toBe("wm");
    expect(chargeKindOf("Road Freight", "Full Load")).toBe("wm");
    expect(informedCharge(JSON.stringify({ charge: "air" }))).toBe("air");
    expect(informedCharge(JSON.stringify({ colli: 1 }))).toBeUndefined();
    expect(informedCharge("nonsense")).toBeUndefined();
  });

  it("is said in the chat message", () => {
    const users = [{ id: "u1", email: "lukas@ourfuture.biz", displayName: "Lukáš" }];
    expect(remeasureNotice({ personInCharge: "lukas@ourfuture.biz" }, users, declared, { ...declared }).message).toBe(
      [
        "Cargo has been remeasured by the warehouse.",
        "Shipment values: 1 colli · 300.0 kg · 0.960 CBM",
        "Remeasured values: 1 colli · 300.0 kg · 0.960 CBM",
        "The remeasured values match the shipment values.",
        "@Lukáš",
      ].join("\n"),
    );
    expect(remeasureNotice({}, users, declared, found).message).toContain("Difference: weight +200.0 kg · volume +5.332 CBM");
  });
});

// Council finding N1: lines with pieces and sizes but no kg per piece - the weight only in Total Weight.
describe("the shipment's figures a remeasurement on Shipments → Warehouse is compared with", () => {
  const sized = [{ pieces: "2", lengthCm: "120", widthCm: "80", heightCm: "100", weightPerPcKg: "", volumePerPcM3: "" }];

  it("are its cargo lines' totals, a figure they lack from its Pcs, Total Weight or Total Volume", () => {
    expect(dimensionFiguresFilled({ pcs: "3", totalWeightTons: "0.45", totalVolumeCbm: "9", cargoDimensions: sized })).toEqual({ colli: 2, weightKg: 450, volumeCbm: 1.92 });
    expect(dimensionFiguresFilled({ pcs: "1,200", totalWeightTons: null, totalVolumeCbm: null, cargoDimensions: [] })).toEqual({ colli: 1200, weightKg: 0, volumeCbm: 0 });
    expect(shipmentFiguresFor({ pcs: "3", totalWeightTons: "0.45", totalVolumeCbm: "9", cargoDimensions: sized }, "declared")).toEqual({ colli: 3, weightKg: 450, volumeCbm: 9 });
  });

  it("so a heavier remeasurement differs, where the empty weight would have been skipped", () => {
    const ours = dimensionFiguresFilled({ pcs: "", totalWeightTons: "0.45", totalVolumeCbm: null, cargoDimensions: sized });
    expect(remeasureVerdict(ours, { colli: 2, weightKg: 600, volumeCbm: 1.92 })).toBe("differs");
  });

  // Review: one line weighed, one not - their 600 kg is not the cargo's; Total Weight's 1.2 t is.
  it("are Total Weight and Total Volume when any line with pieces lacks the figure, not the lines' part of it", () => {
    const partly = [
      { pieces: "1", lengthCm: "120", widthCm: "80", heightCm: "100", weightPerPcKg: "600", volumePerPcM3: "" },
      { pieces: "1", lengthCm: "", widthCm: "", heightCm: "", weightPerPcKg: "", volumePerPcM3: "" },
    ];
    const ours = dimensionFiguresFilled({ pcs: "2", totalWeightTons: "1.2", totalVolumeCbm: "2.5", cargoDimensions: partly });
    expect(ours).toEqual({ colli: 2, weightKg: 1200, volumeCbm: 2.5 });
    // The warehouse weighed the 1,200 kg declared: no "+600 kg".
    expect(remeasureVerdict(ours, { colli: 2, weightKg: 1200, volumeCbm: 2.5 })).toBe("matches");
    // Nothing typed to fill in with: the lines' part is all there is.
    expect(dimensionFiguresFilled({ pcs: "", totalWeightTons: null, totalVolumeCbm: null, cargoDimensions: partly })).toEqual({ colli: 2, weightKg: 600, volumeCbm: 0.96 });
  });

  // SHP-0831: the container says 1,200 kg, one line of two is weighed (600 kg), no Total Weight is typed.
  it("are the containers' Gross Weight and volume after the typed totals, when every container says it", () => {
    const partly = [
      { pieces: "1", lengthCm: "100", widthCm: "100", heightCm: "100", weightPerPcKg: "600", volumePerPcM3: "" },
      { pieces: "1", lengthCm: "", widthCm: "", heightCm: "", weightPerPcKg: "", volumePerPcM3: "" },
    ];
    const box = { id: "c1", grossWeight: "1200", volume: "2" };
    const job = { pcs: "", totalWeightTons: null, totalVolumeCbm: null, freightMode: "Sea Freight", cargoDimensions: partly, containers: [box] };
    expect(dimensionFiguresFilled(job)).toEqual({ colli: 2, weightKg: 1200, volumeCbm: 2 });
    expect(dimensionFiguresFilled({ ...job, containers: [box, { ...box, id: "c2", grossWeight: "300" }] }).weightKg).toBe(1500);
    // The typed Total Weight goes first; a container without a figure, or an air job's, says nothing.
    expect(dimensionFiguresFilled({ ...job, totalWeightTons: "1.1" }).weightKg).toBe(1100);
    expect(dimensionFiguresFilled({ ...job, containers: [box, { id: "c2", grossWeight: "", volume: "" }] })).toEqual({ colli: 2, weightKg: 600, volumeCbm: 1 });
    expect(dimensionFiguresFilled({ ...job, freightMode: "Air Freight" }).weightKg).toBe(600);
    // Every line weighed: the lines are the cargo's.
    expect(dimensionFiguresFilled({ ...job, cargoDimensions: [partly[0]!] }).weightKg).toBe(600);
  });

  // SH31-1498: Operations were told -16,500 kg against the whole box's 18,000 kg.
  it("are not a sea consolidation's container, which is the master's box", () => {
    const line = { pieces: "10", lengthCm: "120", widthCm: "80", heightCm: "130", weightPerPcKg: "", volumePerPcM3: "" };
    const job = { freightMode: "Sea Freight", tradeDirection: "Import", loadType: "Consolidation", cargoDimensions: [line], containers: [{ grossWeight: "18000", volume: "60" }] };
    const ours = dimensionFiguresFilled(job);
    expect(ours).toEqual({ colli: 10, weightKg: 0, volumeCbm: 12.48 });
    expect(differenceText(ours, { colli: 10, weightKg: 1500, volumeCbm: 12.48 })).toBe("weight +1,500.0 kg");
    expect(dimensionFiguresFilled({ ...job, cargoDimensions: [] })).toEqual({ colli: 0, weightKg: 0, volumeCbm: 0 });
    // The typed total stays; a Full Load's container is its own, and a road consolidation has no master's box.
    expect(dimensionFiguresFilled({ ...job, totalWeightTons: "1.6" }).weightKg).toBe(1600);
    expect(dimensionFiguresFilled({ ...job, loadType: "Full Load" }).weightKg).toBe(18000);
    expect(dimensionFiguresFilled({ ...job, department: "Road Department" }).weightKg).toBe(18000);
  });
});

// Council finding L6: Warehouse's tolerance - any piece, more than 5 % on weight, volume or W/M.
describe("a remeasurement from Warehouse", () => {
  const ours = { colli: 10, weightKg: 1000, volumeCbm: 2 };

  it("within its tolerance matches - only the chat message - and the message says so", () => {
    expect(withinTolerance(ours, { colli: 10, weightKg: 1050, volumeCbm: 1.9 })).toBe(true);
    expect(remeasureVerdict(ours, { colli: 10, weightKg: 1040, volumeCbm: 2.05 })).toBe("matches");
    const message = remeasureNotice({}, [], ours, { colli: 10, weightKg: 1040, volumeCbm: 2 }, "").message;
    expect(message).toContain("Difference: weight +40.0 kg - within the 5 % tolerance.");
  });

  // Owl Council 2: the tolerance is a setting of the warehouse. It comes with each Inform Operations
  // and is kept on the history entry, so an older entry is judged by the tolerance of its day.
  it("is judged by the tolerance the warehouse informed with", () => {
    const four = { colli: 10, weightKg: 1040, volumeCbm: 2 };
    expect(remeasureVerdict(ours, four, undefined, 0.03)).toBe("differs");
    expect(remeasureVerdict(ours, four, undefined, 0.1)).toBe("matches");
    expect(withinTolerance(ours, four, 0.03)).toBe(false);
    // A figure only the remeasurement has, moving the charge by 4 %: a difference at 3 %.
    const noVolume = { colli: 10, weightKg: 1000, volumeCbm: 0 };
    expect(chargeChanged(noVolume, { colli: 10, weightKg: 1000, volumeCbm: 1.04 }, "wm", 0.03)).toBe(true);
    expect(chargeChanged(noVolume, { colli: 10, weightKg: 1000, volumeCbm: 1.04 }, "wm")).toBe(false);
    // The message names the tolerance it was judged by.
    expect(remeasureNotice({}, [], ours, four, "", undefined, 0.075).message).toContain("within the 7.5 % tolerance.");
    expect(remeasureNotice({}, [], ours, four, "", undefined, 0.03).message).toContain("Difference: weight +40.0 kg");
    expect(remeasureNotice({}, [], ours, four, "", undefined, 0.03).message).not.toContain("tolerance");
  });

  it("reads the tolerance kept on an Inform Operations' entry; the 5 % for one written before it was kept", () => {
    expect(informedTolerance(JSON.stringify({ source: "warehouse", tolerance: 0.03 }))).toBe(0.03);
    expect(informedTolerance(JSON.stringify({ source: "warehouse" }))).toBe(0.05);
    expect(informedTolerance(JSON.stringify({ tolerance: "0.03" }))).toBe(0.05);
    expect(informedTolerance(JSON.stringify({ tolerance: 3 }))).toBe(0.05);
    expect(informedTolerance("nonsense")).toBe(0.05);
    expect(toleranceOf(0)).toBe(0);
    expect(toleranceOf(undefined)).toBe(0.05);
  });

  it("differs on any piece, or more than 5 % on weight, volume or W/M", () => {
    expect(remeasureVerdict(ours, { ...ours, colli: 11 })).toBe("differs");
    expect(remeasureVerdict(ours, { ...ours, weightKg: 1051 })).toBe("differs");
    expect(remeasureVerdict(ours, { ...ours, volumeCbm: 1.89 })).toBe("differs");
    expect(remeasureVerdict({ colli: 1, weightKg: 3800, volumeCbm: 3.9 }, { colli: 1, weightKg: 3950, volumeCbm: 4.09 })).toBe("matches");
  });

});
