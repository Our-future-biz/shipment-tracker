import { describe, expect, it } from "vitest";
import { ARRIVAL_MRN_REUSED, arrivalMrnReused, cleanMrn, customsChangeNeedsManager, departureMrnReadOnly, hasDepartureMrn, mrnCellText, mrnCheckCharOk, mrnCopiedFromShipment, mrnFieldProblem, mrnMissing, mrnProblem, MRN_HINT, MRN_MISSING, showsDepartureMrn, validMrn } from "./customsMrn";

// Owl Council 2, C1: the web's copy of the server's MRN rules (api overrideCustoms.test.ts holds the same cases).

describe("an MRN's format", () => {
  it("is 18 characters: year, country, 14 letters or digits", () => {
    expect(validMrn("26CZ51000012345678")).toBe(true);
    expect(validMrn(" 26cz 5100 0012 3456 78 ")).toBe(true);
    for (const bad of ["26CZ5100001234A7", "T1 from Hamburg", "26CZ510000123456789", "2ACZ51000012345678", "26C151000012345678", "—", ""]) expect(validMrn(bad), bad).toBe(false);
  });

  it("is stored clean, and an empty field is no problem", () => {
    expect(cleanMrn(" 26cz 5100 0012 3456 78 ")).toBe("26CZ51000012345678");
    expect(cleanMrn("—")).toBe("");
    expect(mrnProblem("")).toBe("");
    expect(mrnProblem(" — ")).toBe("");
    expect(mrnProblem("26CZ51000012345678")).toBe("");
    expect(mrnProblem("26CZ5100001234A7")).toBe(MRN_HINT);
  });
});

describe("who changes the customs procedure and a recorded MRN", () => {
  const linked = { shipmentId: "s1", handling: "Import", customsMode: "SCP", mrn: "26CZ51000012345678", departureMrn: "" };

  it("anyone records an MRN the first time, and changes a record of its own", () => {
    expect(customsChangeNeedsManager(linked, { departureMrn: "26CZ51000099999999" })).toEqual([]);
    expect(customsChangeNeedsManager({ ...linked, mrn: "" }, { mrn: "26CZ51000012345678" })).toEqual([]);
    expect(customsChangeNeedsManager({ ...linked, shipmentId: null }, { customsMode: "T1", mrn: "" })).toEqual([]);
    expect(customsChangeNeedsManager({ ...linked, handling: "Domestic" }, { customsMode: "T1" })).toEqual([]);
  });

  it("a manager changes the procedure, and changes or clears a recorded MRN, on a linked record", () => {
    expect(customsChangeNeedsManager(linked, { customsMode: "T1" })).toEqual(["customs procedure"]);
    expect(customsChangeNeedsManager(linked, { mrn: "" })).toEqual(["MRN"]);
    expect(customsChangeNeedsManager({ ...linked, departureMrn: "26CZ51000099999999" }, { departureMrn: "26CZ51000088888888", customsMode: "T1" })).toEqual(["customs procedure", "release / departure MRN"]);
    // Sent back as it is stored, however written: no change.
    expect(customsChangeNeedsManager(linked, { customsMode: "SCP", mrn: " 26cz51000012345678 " })).toEqual([]);
  });

  it("only outbound cargo has the second MRN", () => {
    expect(hasDepartureMrn({ visit: "výdej", handling: "Import" })).toBe(true);
    expect(hasDepartureMrn({ visit: "příjem", handling: "Export" })).toBe(false);
    expect(hasDepartureMrn({ visit: "výdej", handling: "Domestic" })).toBe(false);
  });

  // Owl Council 2 C5: an export position keeps the MRN copied from the shipment in departureMrn - it was never shown.
  it("shows the departure MRN on an export position, read-only when copied from the shipment", () => {
    expect(showsDepartureMrn({ visit: "příjem", handling: "Export" })).toBe(true);
    expect(showsDepartureMrn({ visit: "výdej", handling: "Import" })).toBe(true);
    expect(showsDepartureMrn({ visit: "příjem", handling: "Import" })).toBe(false);
    expect(showsDepartureMrn({ visit: "příjem", handling: "Domestic" })).toBe(false);
    expect(departureMrnReadOnly({ visit: "příjem", handling: "Export", departureMrnBy: "Shipments" })).toBe(true);
    expect(departureMrnReadOnly({ visit: "příjem", handling: "Export", departureMrnBy: "Jana Nová (Shipments)" })).toBe(true);
    expect(departureMrnReadOnly({ visit: "příjem", handling: "Export", departureMrnBy: "Eva Clerk" })).toBe(false);
    // Outbound keeps its own rules (a manager changes a recorded one).
    expect(departureMrnReadOnly({ visit: "výdej", handling: "Import", departureMrnBy: "Shipments" })).toBe(false);
  });
});

const MRN = "26CZ51000012345678";
const t1 = { visit: "výdej", handling: "Import", customsMode: "T1", customsStatus: "Under Customs Clearance", mrn: "", departureMrn: MRN, impRelease: null, gateOut: null };

// The server's needsAttention MRN rule (api warehouse services/gateMovement.service.ts, overrideCustoms.test.ts cases).
describe("an MRN missing in the Gate Log", () => {
  it("is not missing for T1 cargo leaving under a departure MRN typed at the gate", () => {
    expect(mrnMissing({ ...t1, departureMrnBy: "Eva Clerk" })).toBe(false);
    expect(mrnMissing({ ...t1, departureMrnBy: "" })).toBe(false);
  });
  it("is missing when that MRN was copied from the shipment, or is no MRN", () => {
    expect(mrnMissing({ ...t1, departureMrnBy: "Shipments" })).toBe(true);
    expect(mrnMissing({ ...t1, departureMrnBy: "Jana Nová (Shipments)" })).toBe(true);
    expect(mrnMissing({ ...t1, departureMrn: "T1-77" })).toBe(true);
    expect(mrnMissing({ ...t1, customsMode: "SCP", departureMrnBy: "Eva Clerk" })).toBe(true);
  });
  it("is never missing on incoming, cleared, released, gone or Domestic cargo, nor with an MRN", () => {
    const none = { ...t1, departureMrn: "" };
    expect(mrnMissing(none)).toBe(true);
    expect(mrnMissing({ ...none, visit: "příjem" })).toBe(false);
    expect(mrnMissing({ ...none, customsStatus: "Customs Cleared/Released" })).toBe(false);
    expect(mrnMissing({ ...none, impRelease: "2026-11-30T10:00:00Z" })).toBe(false);
    expect(mrnMissing({ ...none, gateOut: "2026-11-30T10:00:00Z" })).toBe(false);
    expect(mrnMissing({ ...none, handling: "Domestic" })).toBe(false);
    expect(mrnMissing({ ...none, mrn: "26CZ00000000000001" })).toBe(false);
    expect(mrnMissing({ ...none, mrn: "—" })).toBe(true);
  });
});

// The Gate Log's MRN column decides "missing" before it shows a departure MRN, as the server's needsAttention does.
describe("the Gate Log's MRN cell", () => {
  it("says missing beside a departure MRN that does not count", () => {
    expect(mrnCellText({ ...t1, departureMrnBy: "Shipments" })).toBe(MRN_MISSING);
    expect(mrnCellText({ ...t1, departureMrnBy: "Jana Nová (Shipments)" })).toBe(MRN_MISSING);
    expect(mrnCellText({ ...t1, departureMrn: "T1-77", departureMrnBy: "Eva Clerk" })).toBe(MRN_MISSING);
    expect(mrnCellText({ ...t1, customsMode: "SCP", departureMrnBy: "Shipments" })).toBe(MRN_MISSING);
  });

  it("shows the T1 departure MRN typed at the gate, and the record's own MRN first", () => {
    expect(mrnCellText({ ...t1, departureMrnBy: "Eva Clerk" })).toBe(MRN);
    expect(mrnCellText({ ...t1, mrn: " 26CZ00000000000001 ", departureMrnBy: "Shipments" })).toBe("26CZ00000000000001");
  });

  it("shows the MRN copied into an export position coming in: it is never missing", () => {
    expect(mrnCellText({ ...t1, visit: "příjem", handling: "Export", customsMode: "SCP", departureMrnBy: "Shipments" })).toBe(MRN);
  });

  it("is empty when there is nothing to show and nothing missing", () => {
    expect(mrnCellText({ ...t1, departureMrn: "", customsStatus: "Customs Cleared/Released" })).toBe("");
    expect(mrnCellText({ ...t1, departureMrn: null, visit: "příjem" })).toBe("");
  });
});

// Test Council S3-Q3 and S3-03: the same rules as the server's (overrideCustoms.test.ts holds the same values).
describe("an MRN's check character and where a release MRN came from", () => {
  it("shows a typo of one character; nothing that is not a well-formed MRN is judged", () => {
    expect(mrnCheckCharOk("26CZ51000012345678")).toBe(true);
    expect(mrnCheckCharOk(" 26cz 5100 0012 3456 78 ")).toBe(true);
    expect(mrnCheckCharOk("26CZ51000012345679")).toBe(false);
    expect(mrnCheckCharOk("26CZ51000012346678")).toBe(false);
    expect(mrnCheckCharOk("25DE48510000A1B2C2")).toBe(true);
    expect(mrnCheckCharOk("")).toBe(true);
    expect(mrnCheckCharOk("T1 Hamburg 4411")).toBe(true);
  });

  it("knows an MRN copied from the shipment's clearance by who recorded it", () => {
    expect(mrnCopiedFromShipment("Shipments")).toBe(true);
    expect(mrnCopiedFromShipment(" Jana Nová (Shipments) ")).toBe(true);
    expect(mrnCopiedFromShipment("Eva Clerk")).toBe(false);
    expect(mrnCopiedFromShipment("")).toBe(false);
    expect(mrnCopiedFromShipment(undefined)).toBe(false);
  });
});

describe("the arrival MRN typed as the departure MRN of a T1 (CU30-2017)", () => {
  const m = { visit: "výdej", customsMode: "T1", handling: "Import", mrn: "26CZ51000012345678", departureMrn: "", departureMrnBy: "" };

  it("is told in the field, from either side, and nothing is said of another number or procedure", () => {
    expect(mrnFieldProblem(m, "departureMrn", " 26cz 51000012345678")).toBe(ARRIVAL_MRN_REUSED);
    expect(mrnFieldProblem({ ...m, mrn: "", departureMrn: m.mrn }, "mrn", m.mrn)).toBe(ARRIVAL_MRN_REUSED);
    expect(mrnFieldProblem(m, "departureMrn", "26CZ51000099999999")).toBe("");
    expect(mrnFieldProblem(m, "departureMrn", "")).toBe("");
    expect(mrnFieldProblem(m, "departureMrn", "26CZ5100001234A7")).toBe(MRN_HINT);
    expect(mrnFieldProblem({ ...m, customsMode: "SCP" }, "departureMrn", m.mrn)).toBe("");
    // An export record's MRN is its export MRN, not a number it arrived under.
    expect(mrnFieldProblem({ ...m, visit: "příjem", handling: "Export" }, "departureMrn", m.mrn)).toBe("");
  });

  it("knows a record stored so", () => {
    expect(arrivalMrnReused({ ...m, departureMrn: m.mrn })).toBe(true);
    expect(arrivalMrnReused({ ...m, departureMrn: m.mrn, departureMrnBy: "Shipments" })).toBe(false);
  });
});
