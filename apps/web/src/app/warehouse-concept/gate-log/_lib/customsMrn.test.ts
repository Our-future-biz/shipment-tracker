import { describe, expect, it } from "vitest";
import { cleanMrn, customsChangeNeedsManager, hasDepartureMrn, mrnCheckCharOk, mrnCopiedFromShipment, mrnProblem, MRN_HINT, validMrn } from "./customsMrn";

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
