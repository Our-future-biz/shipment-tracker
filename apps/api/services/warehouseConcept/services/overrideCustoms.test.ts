import { describe, expect, it } from "vitest";
import {
  CLEARED_NEEDS_MRN,
  cleanMrn,
  clearedNeedsMrn,
  customsChangeRefusal,
  customsHolds,
  MRN_BLANKS,
  MRN_FORMAT_HINT,
  MRN_FORMAT_SQL,
  mrnFormatRefusal,
  mrnRecorded,
  releaseGatesFor,
  transitPassesCustoms,
  validMrn,
} from "./overrideCustoms";

// Pure rule of the transit Customs line (mock council C1, owner's answer R27): runs in the plain
// test run; the release itself (isArmed, armedSql, the stamp) is tested in tests/gateMovement.test.ts.

const gates = [
  { g: "B/L / release order", s: "OK" as const, note: "" },
  { g: "Customs", s: "Pending" as const, note: "Paperwork Verified" },
  { g: "Charges", s: "OK" as const, note: "" },
];
const MRN = "26CZ51000012345678";
const t1 = { visit: "výdej", customsMode: "T1", mrn: "25DE48510000A1B2C3", departureMrn: MRN };

// Owl Council 2, C1: the arriving T1's number, any text as an MRN, and a T2L all used to pass the line.
describe("transit cargo leaves under its departure MRN", () => {
  it("passes outbound T1 cargo with a real departure MRN, nothing else", () => {
    expect(transitPassesCustoms(t1)).toBe(true);
    // The arrival MRN alone passes nothing; a T2L proves Union status and is no transit document.
    expect(transitPassesCustoms({ ...t1, departureMrn: "" })).toBe(false);
    expect(transitPassesCustoms({ ...t1, customsMode: "T2L" })).toBe(false);
    // Text that is no MRN, another mode, or inbound cargo: Customs still holds.
    expect(transitPassesCustoms({ ...t1, departureMrn: "T1 Hamburg 4411" })).toBe(false);
    expect(transitPassesCustoms({ ...t1, departureMrn: "26CZ5100001234A7" })).toBe(false);
    expect(transitPassesCustoms({ ...t1, departureMrn: " — " })).toBe(false);
    expect(transitPassesCustoms({ ...t1, customsMode: "SCP" })).toBe(false);
    expect(transitPassesCustoms({ ...t1, customsMode: "RDT" })).toBe(false);
    expect(transitPassesCustoms({ ...t1, visit: "příjem" })).toBe(false);
    expect(transitPassesCustoms({})).toBe(false);
    expect(mrnRecorded(null)).toBe(false);
  });

  it("shows the Customs line OK with the MRN and who recorded it, the other lines as they are", () => {
    const read = releaseGatesFor({ ...t1, departureMrnBy: "Eva Clerk" }, gates);
    expect(customsHolds(read)).toBe(false);
    expect(read[1]).toEqual({ g: "Customs", s: "OK", note: `T1 transit — leaves under departure MRN ${MRN} · recorded by Eva Clerk` });
    expect(read[0]).toBe(gates[0]);
    // Without the rule the Customs line comes back as stored.
    expect(releaseGatesFor({ ...t1, departureMrn: "" }, gates)[1]).toBe(gates[1]);
    expect(customsHolds(releaseGatesFor({ ...t1, departureMrn: "" }, gates))).toBe(true);
  });
});

// Owl Council 2, C3: "cleared" was a status set by hand, with no document behind it.
describe("cleared outbound cargo needs the MRN it was released under", () => {
  const cleared = gates.map((x) => (x.g === "Customs" ? { ...x, s: "OK" as const, note: "released" } : x));
  const scp = { visit: "výdej", customsMode: "SCP", mrn: "", departureMrn: "" };

  it("holds the Customs line until the release MRN is recorded, then names it", () => {
    expect(clearedNeedsMrn(scp)).toBe(true);
    const held = releaseGatesFor(scp, cleared);
    expect(held[1]).toEqual({ g: "Customs", s: "Pending", note: CLEARED_NEEDS_MRN });
    expect(customsHolds(held)).toBe(true);
    const passed = releaseGatesFor({ ...scp, departureMrn: ` ${MRN.toLowerCase()} `, departureMrnBy: "Jana Nová (Shipments)" }, cleared);
    expect(passed[1]).toEqual({ g: "Customs", s: "OK", note: `released · MRN ${MRN} · recorded by Jana Nová (Shipments)` });
  });

  it("asks no MRN of Union goods, a T2L and a carnet, nor of inbound cargo", () => {
    for (const customsMode of ["T2L", "ATA Carnet", "C-Goods"]) {
      expect(clearedNeedsMrn({ ...scp, customsMode })).toBe(false);
      expect(releaseGatesFor({ ...scp, customsMode }, cleared)[1]).toBe(cleared[1]);
    }
    expect(releaseGatesFor({ ...scp, visit: "příjem" }, cleared)).toBe(cleared);
    // Gates with no Customs line (Domestic) are left as they are.
    const domestic = [{ g: "Charges", s: "OK" as const, note: "" }];
    expect(releaseGatesFor(scp, domestic)).toBe(domestic);
  });
});

describe("an MRN's format", () => {
  it("is 18 characters, stored clean; an empty field is no problem", () => {
    expect(validMrn(MRN)).toBe(true);
    expect(cleanMrn(" 26cz 5100 0012 3456 78\n")).toBe(MRN);
    expect(cleanMrn("—")).toBe("");
    expect(mrnFormatRefusal("MRN", "")).toBeNull();
    expect(mrnFormatRefusal("MRN", " — ")).toBeNull();
    expect(mrnFormatRefusal("MRN", MRN)).toBeNull();
    expect(mrnFormatRefusal("Release / departure MRN", "26CZ5100001234A7")).toBe(`Release / departure MRN: ${MRN_FORMAT_HINT}`);
    for (const bad of ["T1 from Hamburg", `${MRN}9`, "2ACZ51000012345678", "26C151000012345678"]) expect(validMrn(bad), bad).toBe(false);
    // The SQL twin reads the stored (clean) value with the same pattern.
    expect(new RegExp(MRN_FORMAT_SQL).test(MRN)).toBe(true);
    expect(new RegExp(MRN_FORMAT_SQL).test("26CZ5100001234A7")).toBe(false);
  });
});

describe("who changes the customs procedure and a recorded MRN of a linked record", () => {
  const before = { customsMode: "SCP", mrn: MRN, departureMrn: "" };
  const user = { linked: true, isManager: false, reason: "" };

  it("lets anyone record an MRN the first time, and change a record of its own", () => {
    expect(customsChangeRefusal(before, { departureMrn: "26CZ51000099999999" }, user)).toBeNull();
    expect(customsChangeRefusal({ ...before, mrn: "" }, { mrn: MRN }, user)).toBeNull();
    expect(customsChangeRefusal(before, { customsMode: "T1", mrn: "" }, { ...user, linked: false })).toBeNull();
    // Sent back as stored: no change.
    expect(customsChangeRefusal(before, { customsMode: "SCP", mrn: ` ${MRN.toLowerCase()} ` }, user)).toBeNull();
  });

  it("asks a manager, with a reason, for the procedure and for a recorded MRN changed or cleared", () => {
    expect(customsChangeRefusal(before, { customsMode: "T1" }, user)).toEqual({ denied: expect.stringMatching(/only a manager changes its customs procedure/) });
    expect(customsChangeRefusal(before, { mrn: "" }, user)).toEqual({ denied: expect.stringMatching(/changes its MRN/) });
    const manager = { linked: true, isManager: true, reason: " ok " };
    expect(customsChangeRefusal(before, { customsMode: "T1" }, manager)).toEqual({ refused: expect.stringMatching(/^Give a reason for changing the customs procedure/) });
    expect(customsChangeRefusal({ ...before, departureMrn: MRN }, { customsMode: "T1", departureMrn: "" }, { ...manager, reason: "Onward T1 opened by the broker" })).toBeNull();
  });
});

describe("a whitespace-only MRN is no MRN (review of mock council C1)", () => {
  it("is not recorded, whatever the blanks, and a real one keeps counting with blanks around it", () => {
    for (const blank of [" ", "\t", "\n \r", "\u00a0", "\u2003\u202f", "\ufeff", "\u3000 \u2028"]) {
      expect(mrnRecorded(blank)).toBe(false);
      expect(transitPassesCustoms({ ...t1, departureMrn: blank })).toBe(false);
    }
    expect(mrnRecorded("\u00a0—\t")).toBe(false);
    expect(mrnRecorded("\u00a026CZ5100001234A7\n")).toBe(true);
  });

  it("trims exactly what JavaScript's trim() does, the set the SQL twin passes to btrim", () => {
    for (let c = 0; c <= 0xffff; c++) {
      const ch = String.fromCharCode(c);
      expect(MRN_BLANKS.includes(ch), `U+${c.toString(16)}`).toBe(ch.trim() === "");
    }
  });
});
