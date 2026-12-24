import { describe, expect, it } from "vitest";
import {
  ARRIVAL_MRN_REUSED,
  arrivalMrnReused,
  CLEARED_NEEDS_MRN,
  cleanMrn,
  clearedNeedsMrn,
  copiedMrnFollows,
  MRN_FROM_SHIPMENT_LIKE,
  mrnCopiedFromShipment,
  mrnCheckCharacter,
  mrnCheckCharOk,
  customsChangeRefusal,
  customsHolds,
  linkCarriesTypedRefusal,
  linkedCreateCustomsRefusal,
  MRN_BLANKS,
  MRN_FORMAT_HINT,
  MRN_FORMAT_SQL,
  mrnFormatRefusal,
  mrnRecorded,
  releaseGatesFor,
  reusedMrnRefusal,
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

// Test Council S3-03: the release MRN copied from a cleared shipment stayed on the record when the shipment fell
// back from cleared, and the release read it as T1 cargo's onward transit document.
describe("an MRN copied from the shipment's clearance is no transit document", () => {
  it("knows a copy by who recorded it: Shipments, or the one who cleared the shipment there", () => {
    expect(mrnCopiedFromShipment("Shipments")).toBe(true);
    expect(mrnCopiedFromShipment(" Jana Nová (Shipments) ")).toBe(true);
    for (const typed of ["Eva Clerk", "", null, undefined, "Shipments desk", "Jana (Shipments) Nová"]) expect(mrnCopiedFromShipment(typed), String(typed)).toBe(false);
    // The SQL twin's pattern names the same suffix.
    expect(MRN_FROM_SHIPMENT_LIKE).toBe("% (Shipments)");
  });

  it("does not pass a Customs line that is not OK, on T1 cargo either; typed at the gate it passes as before", () => {
    for (const departureMrnBy of ["Shipments", "Jana Nová (Shipments)"]) {
      const copied = { ...t1, departureMrnBy };
      expect(transitPassesCustoms(copied)).toBe(false);
      const read = releaseGatesFor(copied, gates);
      expect(read[1]).toBe(gates[1]);
      expect(customsHolds(read)).toBe(true);
    }
    expect(transitPassesCustoms({ ...t1, departureMrnBy: "Eva Clerk" })).toBe(true);
    expect(transitPassesCustoms({ ...t1, departureMrnBy: "" })).toBe(true);
  });

  it("still names the release of cargo that is cleared", () => {
    const cleared = gates.map((x) => (x.g === "Customs" ? { ...x, s: "OK" as const, note: "released" } : x));
    const read = releaseGatesFor({ ...t1, departureMrnBy: "Jana Nová (Shipments)" }, cleared);
    expect(read[1]).toEqual({ g: "Customs", s: "OK", note: `released · MRN ${MRN} · recorded by Jana Nová (Shipments)` });
  });

  it("is taken from the shipment while none is here, and follows a corrected one; an MRN recorded at the gate is kept", () => {
    const other = "26CZ51000099999999";
    expect(copiedMrnFollows({ departureMrn: "", departureMrnBy: "" }, MRN)).toBe(true);
    expect(copiedMrnFollows({ departureMrn: " — ", departureMrnBy: "" }, MRN)).toBe(true);
    expect(copiedMrnFollows({ departureMrn: MRN, departureMrnBy: "Jana Nová (Shipments)" }, other)).toBe(true);
    expect(copiedMrnFollows({ departureMrn: MRN, departureMrnBy: "Shipments" }, ` ${MRN.toLowerCase()} `)).toBe(false);
    expect(copiedMrnFollows({ departureMrn: MRN, departureMrnBy: "Eva Clerk" }, other)).toBe(false);
    // No real MRN on the shipment: nothing to take, and a copy is not cleared.
    expect(copiedMrnFollows({ departureMrn: "", departureMrnBy: "" }, "T1 Hamburg")).toBe(false);
    expect(copiedMrnFollows({ departureMrn: MRN, departureMrnBy: "Shipments" }, "")).toBe(false);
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

// Test Council S3-Q3: only the shape was checked, so a typo of one digit passed. A hint for now, not a refusal.
describe("an MRN's check character", () => {
  it("is worked out over the 17 characters before it (ISO 6346: letters from A = 10, skipping multiples of 11)", () => {
    expect(mrnCheckCharacter("26CZ5100001234567")).toBe("8");
    expect(mrnCheckCharacter("25DE48510000A1B2C")).toBe("2");
    expect(mrnCheckCharacter("26CZ0000000000000")).toBe("7");
  });

  it("shows a typo of one character, and judges nothing that is not a well-formed MRN", () => {
    expect(mrnCheckCharOk(MRN)).toBe(true);
    expect(mrnCheckCharOk(" 26cz 5100 0012 3456 78 ")).toBe(true);
    expect(mrnCheckCharOk("26CZ51000012345679")).toBe(false);
    expect(mrnCheckCharOk("26CZ51000012346678")).toBe(false);
    expect(mrnCheckCharOk("26CZ00000000000000")).toBe(false);
    // Empty, or no MRN at all: the format's own refusal speaks, not this one.
    expect(mrnCheckCharOk("")).toBe(true);
    expect(mrnCheckCharOk("T1 Hamburg 4411")).toBe(true);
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

// Test Council S3-08: the create endpoint took a typed "cleared", T1 and a departure MRN for a record linked to a shipment.
describe("a new record linked to a shipment", () => {
  const defaults = { customsStatus: "Waiting For Commercial Paperwork", customsMode: "SCP" };

  it("is not created with a typed customs status, procedure or MRN", () => {
    expect(linkedCreateCustomsRefusal({ customsStatus: "Customs Cleared/Released", customsMode: "T1", departureMrn: MRN }, defaults)).toMatch(
      /^A record linked to a shipment is not created with a typed customs status, customs procedure, release \/ departure MRN — /,
    );
    expect(linkedCreateCustomsRefusal({ mrn: ` ${MRN.toLowerCase()} ` }, defaults)).toMatch(/typed MRN — /);
    expect(linkedCreateCustomsRefusal({ customsMode: "T1" }, defaults)).toMatch(/typed customs procedure — /);
  });

  it("is created with nothing typed, or the defaults sent back", () => {
    expect(linkedCreateCustomsRefusal({}, defaults)).toBeNull();
    expect(linkedCreateCustomsRefusal({ ...defaults, mrn: " — ", departureMrn: "" }, defaults)).toBeNull();
  });
});

// Review of Test Council system-26 (the reviewers' linkLater.test.ts): T1 and a departure MRN typed on a record of its
// own, then linked by a plain user - the rules read the record as it was, unlinked, and the Customs line passed.
describe("a record of its own linked to a shipment", () => {
  const defaults = { customsStatus: "Waiting For Commercial Paperwork", customsMode: "SCP" };

  it("is a manager's to link while it carries a typed procedure, status or Shipment Owner", () => {
    expect(linkCarriesTypedRefusal({ customsStatus: defaults.customsStatus, customsMode: "T1" }, false, defaults)).toMatch(/^This record carries a typed customs procedure — only a manager links it to a shipment/);
    expect(linkCarriesTypedRefusal({ customsStatus: "Customs Cleared/Released", customsMode: "T1" }, true, defaults)).toMatch(/typed customs status and customs procedure and Shipment Owner — /);
    expect(linkCarriesTypedRefusal(defaults, true, defaults)).toMatch(/typed Shipment Owner — /);
  });

  it("is anybody's to link with the defaults - the MRNs a plain user records on a linked record anyway", () => {
    expect(linkCarriesTypedRefusal(defaults, false, defaults)).toBeNull();
  });

  it("is judged as linked for the procedure in the save that links it", () => {
    const before = { customsMode: "SCP", mrn: "", departureMrn: "" };
    expect(customsChangeRefusal(before, { customsMode: "T1", departureMrn: MRN }, { linked: true, isManager: false, reason: "" })).toEqual({ denied: expect.stringMatching(/only a manager changes its customs procedure/) });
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

// Mock test CU30-2017 / 2174: the arrival MRN typed again as the departure MRN passed the T1's Customs line.
describe("the number a T1 arrived under is no onward document", () => {
  const same = { ...t1, mrn: MRN };

  it("does not pass the Customs line, however the arrival MRN is written, cleared or not", () => {
    expect(arrivalMrnReused(same)).toBe(true);
    expect(arrivalMrnReused({ ...same, mrn: " 26cz 5100 0012 3456 78 " })).toBe(true);
    expect(transitPassesCustoms(same)).toBe(false);
    expect(releaseGatesFor(same, gates)[1]).toEqual({ g: "Customs", s: "Pending", note: ARRIVAL_MRN_REUSED });
    const cleared = gates.map((g) => (g.g === "Customs" ? { ...g, s: "OK" as const } : g));
    expect(clearedNeedsMrn(same)).toBe(true);
    expect(releaseGatesFor(same, cleared)[1]).toEqual({ g: "Customs", s: "Pending", note: ARRIVAL_MRN_REUSED });
  });

  it("says nothing of two different numbers, an empty one, or another procedure", () => {
    expect(arrivalMrnReused(t1)).toBe(false);
    expect(arrivalMrnReused({ ...t1, mrn: "", departureMrn: "" })).toBe(false);
    expect(arrivalMrnReused({ ...same, customsMode: "SCP" })).toBe(false);
    expect(arrivalMrnReused({ ...same, customsMode: "T2L" })).toBe(false);
    // Copied from the shipment, not typed: it passes no T1 line anyway.
    expect(arrivalMrnReused({ ...same, departureMrnBy: "Shipments" })).toBe(false);
    // An export record's one MRN is its export MRN, not a number it arrived under.
    expect(arrivalMrnReused({ ...same, visit: "příjem" })).toBe(false);
  });

  it("refuses the save from either field or the procedure, and lets an older record change its other fields", () => {
    const none = { visit: "výdej", customsMode: "T1", mrn: MRN, departureMrn: "" };
    const other = "26CZ51000099999999";
    expect(reusedMrnRefusal(none, { ...none, departureMrn: ` ${MRN.toLowerCase()} ` })).toBe(ARRIVAL_MRN_REUSED);
    expect(reusedMrnRefusal({ ...none, mrn: other, departureMrn: MRN }, { ...none, departureMrn: MRN })).toBe(ARRIVAL_MRN_REUSED);
    expect(reusedMrnRefusal({ ...none, customsMode: "SCP", departureMrn: MRN }, { ...none, departureMrn: MRN })).toBe(ARRIVAL_MRN_REUSED);
    expect(reusedMrnRefusal({ ...none, departureMrn: MRN }, { ...none, departureMrn: MRN })).toBeNull();
    expect(reusedMrnRefusal({ ...none, departureMrn: MRN }, { ...none, departureMrn: other })).toBeNull();
    const inbound = { ...none, visit: "příjem", departureMrn: MRN };
    expect(reusedMrnRefusal(none, inbound)).toBeNull();
    expect(reusedMrnRefusal(inbound, { ...none, departureMrn: MRN })).toBe(ARRIVAL_MRN_REUSED);
  });
});
