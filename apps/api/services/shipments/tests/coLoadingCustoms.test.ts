import { describe, expect, it, vi } from "vitest";
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("~encore/clients", () => ({}));

import { customsFactsOf, exportMrnOf, mrnMissingIn, NO_MRN_REASON_MAX, noMrnRefusal, noMrnWords, type CustomsOf } from "../lib/coLoadingCustoms";
import { dangerousUnnamedIn, goodsHalfNamed, goodsNamed } from "../lib/boxUtilization";
import { goAheadHolds, goAheadNote, joinsClosedRefusal, stageMoveRefusal } from "../lib/coLoadingLoadState";
import { screeningDaysProblem } from "../lib/coLoadingSettings";

// The rules of Council Outlay 19, step 8: customs facts (C5), dangerous goods with their facts (C4), a matched party's cargo in
// a closed box and how long a clear screening counts (C8).
const MRN = "26CZ6500001A2B3C47";
const shipment = (more: Partial<CustomsOf> = {}): CustomsOf => ({ department: "Sea Freight", status: "Booked", mrn: "", customsDeadline: "", customsProcedure: "", ...more }) as CustomsOf;

describe("the export MRN of a box (C5)", () => {
  it("is wanted of cargo that leaves the country, and only a valid one counts", () => {
    expect(exportMrnOf(shipment(), "export")).toBe("missing");
    expect(exportMrnOf(shipment({ mrn: "promised" }), "export")).toBe("missing");
    expect(exportMrnOf(shipment({ mrn: MRN }), "export")).toBe("given");
    expect(exportMrnOf(shipment(), "import")).toBeUndefined();
  });

  it("is counted over what is in the box: not a cancelled one, nor one short-shipped", () => {
    const row = (loadState: "booked" | "loaded" | "short_shipped", exportMrn?: "given" | "missing", counted = true) => ({ counted, loadState, exportMrn });
    expect(mrnMissingIn([row("booked", "missing"), row("loaded", "given"), row("short_shipped", "missing"), row("booked", "missing", false), row("booked")])).toEqual({ missing: 1, of: 2 });
    expect(mrnMissingIn([row("booked")])).toBeNull();
  });

  it("is asked about in a sentence that names the shipments, and the answer is kept in the history", () => {
    expect(noMrnRefusal([], undefined)).toBeNull();
    expect(noMrnRefusal(["CZ1"], "  ")).toBe("CZ1 has no export MRN: say why it is loaded all the same.");
    expect(noMrnRefusal(["CZ2", "CZ1"], undefined)).toBe("CZ1, CZ2 have no export MRN: say why they are loaded all the same.");
    expect(noMrnRefusal(["CZ1"], "x".repeat(NO_MRN_REASON_MAX + 1))).toBe("Keep the reason to 300 characters.");
    expect(noMrnRefusal(["CZ1"], "customs system down")).toBeNull();
    expect(noMrnWords(["CZ2", "CZ1"], " customs system down ")).toBe("no export MRN on CZ1, CZ2: customs system down");
    expect(noMrnWords([], "x")).toBe("");
  });

  it("stands beside the customs status and the T1 office", () => {
    expect(customsFactsOf(shipment({ mrn: ` ${MRN} `, customsOffice: " CZ650000 " }), [])).toMatchObject({ mrn: MRN, office: "CZ650000" });
  });
});

describe("dangerous goods with their facts (C4)", () => {
  const user = { unmarked: 0, markLoaded: false, isManager: false };
  it("are named by a UN number and a class together", () => {
    const line = (adrUn: string, adrClass: string) => ({ adrUn, adrClass, adrPackingGroup: "", adrLimitedQuantity: false }) as unknown as Parameters<typeof goodsNamed>[0];
    expect([line("1263", "3"), line("1263", " "), line("", "3"), line("", "")].map((l) => [goodsNamed(l), goodsHalfNamed(l)])).toEqual([[true, false], [false, true], [false, true], [false, false]]);
  });

  it("hold closing and leaving for a user while one is not named; a manager says why", () => {
    expect(stageMoveRefusal("open", "closed", { ...user, dangerousUnnamed: 1 })).toEqual({ denied: "A dangerous shipment has no UN number and class: only a manager sets it to Closed for cargo, with the reason." });
    expect(stageMoveRefusal("open", "closed", { ...user, isManager: true, dangerousUnnamed: 1, screeningReason: "MSDS on its way" })).toBeNull();
    expect(stageMoveRefusal("open", "closed", { ...user, dangerousUnnamed: 0 })).toBeNull();
    expect(goAheadHolds("closed", "departed", { dangerousUnnamed: 2 })).toHaveLength(1);
    expect(goAheadNote(goAheadHolds("open", "closed", { dangerousUnnamed: 1 }), "MSDS on its way")).toContain("1 dangerous shipment without UN number and class");
  });

  it("are counted only while in the box", () => {
    const row = (loadState: "booked" | "loaded" | "short_shipped", more: object = {}) => ({ counted: true, loadState, dangerous: true, dangerousUnnamed: true as const, ...more });
    expect(dangerousUnnamedIn([row("booked"), row("short_shipped"), row("booked", { counted: false }), row("loaded", { dangerousUnnamed: undefined })])).toBe(1);
  });
});

describe("a matched party's cargo in a closed box, and the days of a clear (C8)", () => {
  it("joins only by a manager, and nobody else while the screening cannot be read; an open box asks nothing", () => {
    expect(joinsClosedRefusal(true, false, { hits: 1, read: true })).toBe("A party on a shipment matched in sanctions screening: only managers and admins put it in a box that is closed for cargo.");
    expect(joinsClosedRefusal(true, false, { hits: 0, read: false })).toContain("could not be read");
    expect(joinsClosedRefusal(true, false, { hits: 0, read: true })).toBeNull();
    expect(joinsClosedRefusal(true, true, { hits: 2, read: true })).toBeNull();
    expect(joinsClosedRefusal(false, false, { hits: 2, read: true })).toBeNull();
  });

  it("counts for 30 to 365 whole days", () => {
    for (const days of [30, 180, 365]) expect(screeningDaysProblem(days)).toBeFalsy();
    for (const days of [29, 366, 90.5, 0, -1, NaN]) expect(screeningDaysProblem(days), String(days)).toBeTruthy();
  });
});
