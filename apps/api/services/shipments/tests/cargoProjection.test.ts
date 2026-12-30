import { describe, expect, it } from "vitest";
import {
  NOT_STACKABLE,
  STACKABLE,
  cargoStackability,
  houseCargo,
  dimensionVolumePerPiece,
  fmtNum,
  invalidContainerNumber,
  repeatedContainerNumber,
  invoiceValueByCurrency,
  isValidContainerNumber,
  matchContainerRows,
  renumberedContainers,
  normalizeContainerNumber,
  num,
  projectCargo,
  teuForType,
} from "../lib/cargoProjection";
import type { CargoDimensionLine, CargoItemLine, ContainerLine } from "../interfaces/interfaces";

const container = (over: Partial<ContainerLine> = {}): ContainerLine => ({
  containerNumber: "",
  sealNumber: "",
  type: "",
  teu: "",
  packages: "",
  packageType: "",
  grossWeight: "",
  volume: "",
  ...over,
});

const item = (over: Partial<CargoItemLine> = {}): CargoItemLine => ({
  cargoDescription: "",
  hsCode: "",
  pieces: "",
  packageType: "",
  grossWeight: "",
  commercialInvoiceValue: "",
  currency: "",
  ...over,
});

const dim = (over: Partial<CargoDimensionLine> = {}): CargoDimensionLine => ({
  pieces: "",
  lengthCm: "",
  widthCm: "",
  heightCm: "",
  weightPerPcKg: "",
  packageType: "",
  stackable: "",
  ...over,
});

describe("num", () => {
  it("parses free-text numbers", () => {
    expect(num("1 353.5")).toBe(1353.5);
    expect(num("1,5")).toBe(1.5);
    expect(num("abc")).toBe(0);
    expect(num("")).toBe(0);
    expect(num(undefined)).toBe(0);
  });
});

describe("fmtNum", () => {
  it("formats en-US, integers without decimals, otherwise max 2", () => {
    expect(fmtNum(12500)).toBe("12,500");
    expect(fmtNum(1353.456)).toBe("1,353.46");
  });
});

describe("teuForType", () => {
  it("derives TEU from the type prefix", () => {
    expect(teuForType("20' GP")).toBe("1");
    expect(teuForType("40' HC")).toBe("2");
    expect(teuForType("")).toBe("");
    // 45-foot equipment counts as two TEU, like a 40'.
    expect(teuForType("45' HQ")).toBe("2");
  });
});

describe("dimensionVolumePerPiece", () => {
  it("computes L×W×H in m³", () => {
    expect(dimensionVolumePerPiece(dim({ lengthCm: "120", widthCm: "100", heightCm: "88" }))).toBeCloseTo(1.056, 3);
  });

  it("takes the typed volume when the sizes are not all known", () => {
    expect(dimensionVolumePerPiece(dim({ volumePerPcM3: "0.75" }))).toBe(0.75);
    expect(dimensionVolumePerPiece(dim({ lengthCm: "120", widthCm: "80", volumePerPcM3: "0,5" }))).toBe(0.5);
  });

  it("goes by the sizes once all three are known, whatever was typed", () => {
    expect(dimensionVolumePerPiece(dim({ lengthCm: "100", widthCm: "100", heightCm: "100", volumePerPcM3: "9" }))).toBe(1);
  });

  it("counts a typed volume in the shipment's total", () => {
    const p = projectCargo([], [], [dim({ pieces: "4", weightPerPcKg: "300", volumePerPcM3: "0.8" })]);
    expect(p.totalVolumeM3).toBe("3.2");
    expect(p.totalGrossWeightKg).toBe("1,200");
  });
});

describe("invoiceValueByCurrency", () => {
  it("sums per currency; a value without one stands alone", () => {
    const invoices = [
      { value: "12 500", currency: "usd" },
      { value: "3000", currency: "EUR" },
      { value: "500", currency: "USD" },
      { value: "40", currency: "" },
    ];
    expect(invoiceValueByCurrency(invoices)).toBe("13,000 USD, 3,000 EUR, 40");
  });

  it("skips zero/empty values", () => {
    expect(invoiceValueByCurrency([{ value: "", currency: "EUR" }])).toBe("");
  });

  it("reads a value with thousands separators as the amount it is, not 12.50", () => {
    const invoices = [
      { value: "12,500.00", currency: "USD" },
      { value: "1.250,50", currency: "EUR" },
      { value: "2,000", currency: "EUR" },
    ];
    expect(invoiceValueByCurrency(invoices)).toBe("12,500 USD, 3,250.5 EUR");
  });

  it("counts nothing for text that is no amount", () => {
    expect(invoiceValueByCurrency([{ value: "approx. 5000", currency: "USD" }, { value: "100", currency: "USD" }])).toBe("100 USD");
  });
});

describe("projectCargo", () => {
  it("prefers container declarations", () => {
    const p = projectCargo(
      [
        container({ type: "40' HC", teu: "2", packages: "10", grossWeight: "1000", volume: "20", packageType: "Cartons" }),
        container({ type: "40' HC", teu: "2", packages: "1", grossWeight: "353", volume: "5.5" }),
        container({ type: "20' GP", teu: "1" }),
      ],
      [item({ pieces: "99", grossWeight: "9999", packageType: "Pallet(s)", hsCode: "8531", cargoDescription: "Speakers" })],
      [dim({ pieces: "99", lengthCm: "100", widthCm: "100", heightCm: "100", weightPerPcKg: "1" })],
    );
    expect(p.pcs).toBe("11");
    expect(p.totalGrossWeightKg).toBe("1,353");
    expect(p.totalVolumeM3).toBe("25.5");
    expect(p.totalTeu).toBe("5");
    // The dry box saved before it was named DC counts as one of today's (MJ31-1239).
    expect(p.containerTypeSummary).toBe("2× 40' HC, 1× 20' DC");
    expect(projectCargo([container({ type: "20' GP" }), container({ type: "20' DC" })], [], []).containerTypeSummary).toBe("2× 20' DC");
    // items before containers, unique values only
    expect(p.typeOfPackages).toBe("Pallet(s), Cartons");
  });

  it("falls back to cargo items, then dimensions", () => {
    const items = [
      item({ pieces: "4", grossWeight: "40", hsCode: "8531", cargoDescription: "A" }),
      item({ pieces: "6", grossWeight: "60", hsCode: "8531", cargoDescription: "B" }),
    ];
    const dims = [dim({ pieces: "10", lengthCm: "100", widthCm: "100", heightCm: "100", weightPerPcKg: "5" })];
    const p = projectCargo([], items, dims);
    expect(p.pcs).toBe("10"); // from items
    expect(p.totalGrossWeightKg).toBe("100"); // from items
    expect(p.totalVolumeM3).toBe("10"); // from dims — items never provide volume
    expect(p.hsCode).toBe("8531");
    expect(p.cargoDescription).toBe("A; B");

    const dimsOnly = projectCargo([], [], dims);
    expect(dimsOnly.pcs).toBe("10");
    expect(dimsOnly.totalGrossWeightKg).toBe("50");
  });

  it("returns empty strings when there is no data", () => {
    const p = projectCargo([], [], []);
    expect(p.pcs).toBe("");
    expect(p.totalTeu).toBe("");
    expect(p.totalGrossWeightKg).toBe("");
    expect(p.totalVolumeM3).toBe("");
    expect(p.containerTypeSummary).toBe("");
  });
});

describe("container numbers", () => {
  it("normalizes to uppercase without separators", () => {
    expect(normalizeContainerNumber("msmu 272727-7")).toBe("MSMU2727277");
  });

  it("accepts 4 letters + 7 digits in any spacing, and an empty row", () => {
    expect(isValidContainerNumber("MSKU1234567")).toBe(true);
    expect(isValidContainerNumber("mskU 123456-7")).toBe(true);
    expect(isValidContainerNumber("")).toBe(true);
  });

  it("rejects anything else", () => {
    expect(isValidContainerNumber("TBA")).toBe(false);
    expect(isValidContainerNumber("MSK1234567")).toBe(false);
    expect(isValidContainerNumber("MSKU123456")).toBe(false);
    expect(isValidContainerNumber("MSKU12345678")).toBe(false);
  });
});

describe("which container row a line updates", () => {
  const A = "0b8e1d2c-0000-4000-8000-00000000000a";
  const B = "0b8e1d2c-0000-4000-8000-00000000000b";
  const N = "0b8e1d2c-0000-4000-8000-00000000000c";
  const ids = (lines: ContainerLine[]) => matchContainerRows([A, B], lines).map(({ id, insertId }) => ({ id, insertId }));

  it("matches a line to the row it names, wherever it stands", () => {
    expect(ids([container({ id: B }), container({ id: A })])).toEqual([{ id: B }, { id: A }]);
  });

  it("inserts a line with an id the client made under that id, never taking a row by position", () => {
    expect(ids([container({ id: N }), container({ id: B })])).toEqual([{ id: null, insertId: N }, { id: B }]);
  });

  it("gives a line without a usable id the unclaimed row at its position, and a new row past them", () => {
    expect(ids([container(), container({ id: "row-2" }), container()])).toEqual([{ id: A }, { id: B }, { id: null }]);
    expect(ids([container({ id: B }), container()])).toEqual([{ id: B }, { id: null }]);
  });

  it("lets a row or a client-made id be claimed once: a repeated id counts as no id", () => {
    expect(ids([container({ id: A }), container({ id: A }), container({ id: A })])).toEqual([{ id: A }, { id: B }, { id: null }]);
    expect(matchContainerRows([], [container({ id: N }), container({ id: N })]).map((m) => m.insertId)).toEqual([N, undefined]);
  });
});

// Fault 86 of MJ31: "Discharged" kept the old number, so the corrected container's free time stopped counting.
describe("the container numbers a write corrects", () => {
  const A = "0b8e1d2c-0000-4000-8000-00000000000a";
  const B = "0b8e1d2c-0000-4000-8000-00000000000b";
  const N = "0b8e1d2c-0000-4000-8000-00000000000c";
  const stored = [{ id: A, containerNumber: "TESU1717225" }, { id: B, containerNumber: "MSKU1234565" }];
  const changes = (lines: ContainerLine[]) => [...renumberedContainers(stored, lines)];

  it("are those of rows that stay, however they are spaced", () => {
    expect(changes([container({ id: A, containerNumber: "TESU 171733-3" }), container({ id: B, containerNumber: "MSKU 123456-5" })])).toEqual([["TESU1717225", "TESU1717333"]]);
    expect(changes([container({ id: B, containerNumber: "MSKU1234565" })])).toEqual([]);
  });

  it("are both of two swapped ones, and none for a number cleared or typed on another row", () => {
    expect(changes([container({ id: A, containerNumber: "MSKU1234565" }), container({ id: B, containerNumber: "TESU1717225" })])).toEqual([["TESU1717225", "MSKU1234565"], ["MSKU1234565", "TESU1717225"]]);
    expect(changes([container({ id: A, containerNumber: "" }), container({ id: B, containerNumber: "MSKU1234565" })])).toEqual([]);
    expect(changes([container({ id: A, containerNumber: "TESU1717333" }), container({ id: B, containerNumber: "MSKU1234565" }), container({ id: N, containerNumber: "TESU1717225" })])).toEqual([]);
  });
});

describe("a house's cargo on its master job", () => {
  const stored = { pcs: "", typeOfPackages: "", totalWeightTons: null, totalVolumeCbm: null };
  const dim = (over: Partial<Record<"pieces" | "weightPerPcKg" | "lengthCm" | "widthCm" | "heightCm" | "stackable" | "packageType", string>> = {}) => ({
    pieces: "2", weightPerPcKg: "100", lengthCm: "100", widthCm: "100", heightCm: "50", volumePerPcM3: "", stackable: "", packageType: "", ...over,
  });

  it("is worked out from the dimension rows: pieces, weight, volume and stackability", () => {
    const cargo = houseCargo(stored, [], [], [dim({ stackable: STACKABLE }), dim({ pieces: "1", stackable: NOT_STACKABLE })]);
    expect(cargo).toMatchObject({ pieces: "3", weightKg: "300", volumeM3: "1.5", stackability: NOT_STACKABLE });
  });

  it("is stackable only when a row says so, and empty when none says either", () => {
    expect(cargoStackability([dim({ stackable: STACKABLE }), dim()])).toBe(STACKABLE);
    expect(cargoStackability([dim()])).toBe("");
  });

  // User council O2 / E7: a dimension row gives the pieces but no package type; the typed one stays.
  it("takes each field the rows give none of from the stored fields, and the rows' where they give one", () => {
    const typed = { pcs: "22", typeOfPackages: "Pallets", totalWeightTons: null, totalVolumeCbm: null };
    expect(houseCargo(typed, [], [], [dim()])).toMatchObject({ pieces: "2", packages: "Pallets" });
    expect(houseCargo(typed, [container({ packages: "", packageType: "Cartons" })], [], [])).toMatchObject({ pieces: "22", packages: "Cartons" });
  });

  it("shows a package type given only on a dimension line, after the shipment's own (MJ30-1182)", () => {
    const lines = [dim({ packageType: "Crates" }), dim({ packageType: "Crates" })];
    expect(houseCargo(stored, [], [], lines)).toMatchObject({ packages: "Crates" });
    expect(houseCargo({ ...stored, typeOfPackages: "Pallets" }, [], [], lines)).toMatchObject({ packages: "Pallets" });
  });

  it("gives the weight and volume not rounded too, for a total; none when there is none", () => {
    const small = dim({ pieces: "1", weightPerPcKg: "10.04", heightCm: "1.2345" });
    expect(houseCargo(stored, [], [], [small])).toMatchObject({ weightKgExact: 10.04, volumeM3Exact: expect.closeTo(0.012345, 9) });
    expect(houseCargo(stored, [], [], [])).not.toHaveProperty("weightKgExact");
  });

  it("falls back to the stored fields on a shipment without rows, weight from tons to kg", () => {
    const cargo = houseCargo({ pcs: "12", typeOfPackages: "Pallets", totalWeightTons: "1.25", totalVolumeCbm: "3.5" }, [], [], []);
    expect(cargo).toEqual({ pieces: "12", packages: "Pallets", weightKg: "1,250", volumeM3: "3.5", weightKgExact: 1250, volumeM3Exact: 3.5, stackability: "" });
  });
});

// Mock test council n19: a number a container already has is not asked again.
describe("invalidContainerNumber", () => {
  const stored = [{ id: "c1", containerNumber: "TBA" }];

  it("lets a number the container its id names already has through", () => {
    expect(invalidContainerNumber([{ id: "c1", containerNumber: "TBA" }], stored)).toBeUndefined();
    expect(invalidContainerNumber([{ id: "c1", containerNumber: " tba " }], stored)).toBeUndefined();
    expect(invalidContainerNumber(undefined, stored)).toBeUndefined();
  });

  // A line with no id is a new container: it does not borrow a stored container's bad number.
  it("asks a new line with no id, also when a stored container has the same bad number", () => {
    expect(invalidContainerNumber([{ containerNumber: "TBA" }], stored)).toBe("TBA");
    expect(invalidContainerNumber([{ id: "", containerNumber: "TBA" }], stored)).toBe("TBA");
    expect(invalidContainerNumber([{ id: "c1", containerNumber: "TBA" }, { containerNumber: "TBA" }], stored)).toBe("TBA");
    expect(invalidContainerNumber([{ containerNumber: "MSKU1234567" }], stored)).toBeUndefined();
  });

  it("names a new or changed number that is no container number", () => {
    expect(invalidContainerNumber([{ id: "c1", containerNumber: "TBD" }], stored)).toBe("TBD");
    expect(invalidContainerNumber([{ id: "c2", containerNumber: "TBA" }], stored)).toBe("TBA");
    expect(invalidContainerNumber([{ containerNumber: "XYZ" }], [])).toBe("XYZ");
    expect(invalidContainerNumber([{ id: "c1", containerNumber: "MSKU1234567" }], stored)).toBeUndefined();
  });
});

describe("repeatedContainerNumber (SH31-1636)", () => {
  const rows = (...numbers: string[]) => numbers.map((containerNumber) => ({ containerNumber }));

  it("names a number listed twice, however it is written; containers without a number are not alike", () => {
    expect(repeatedContainerNumber(rows("MSKU1234565", "TESU4000006", "msku 123456-5"), [])).toBe("MSKU1234565");
    expect(repeatedContainerNumber(rows("MSKU1234565", "", " "), [])).toBeUndefined();
    expect(repeatedContainerNumber(undefined, [])).toBeUndefined();
  });

  it("lets a job that already has it twice be saved, never a third time", () => {
    const stored = rows("MSKU1234565", "MSKU1234565");
    expect(repeatedContainerNumber(rows("MSKU1234565", "MSKU1234565"), stored)).toBeUndefined();
    expect(repeatedContainerNumber(rows("MSKU1234565", "MSKU1234565", "MSKU1234565"), stored)).toBe("MSKU1234565");
    expect(repeatedContainerNumber(rows("MSKU1234565", "MSKU1234565"), rows("MSKU1234565"))).toBe("MSKU1234565");
  });
});
