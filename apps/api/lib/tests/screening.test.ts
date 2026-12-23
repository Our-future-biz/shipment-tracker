import { describe, expect, it } from "vitest";
import { formerNamesAfter, isScreeningHit, isUnscreened, screeningChangedSince, screeningCountry, screeningLapses, screeningNameKey, screeningRefusal, screeningState, SCREENING_STATE_ORDER } from "../screening";

// Sanctions screening of a party (Owl Council 2, C9): the app keeps the word of who checked.

describe("where a party stands", () => {
  const today = "2026-11-26";
  it("is clear for a year after a clear screening, then due again", () => {
    expect(screeningState({ result: "clear", screenedAt: "2026-03-01T09:00:00Z" }, today)).toBe("clear");
    expect(screeningState({ result: "clear", screenedAt: "2025-11-26T09:00:00Z" }, today)).toBe("clear");
    expect(screeningState({ result: "clear", screenedAt: "2025-11-25T09:00:00Z" }, today)).toBe("due");
    expect(screeningState({ result: "clear", screenedAt: new Date("2024-01-01T00:00:00Z") }, today)).toBe("due");
  });

  it("counts the year from the Prague day it was screened on: 00:30 there is still the day before in UTC", () => {
    // 26.11.2025 00:30 in Prague (winter time, UTC+1): a year to the day by 26.11.2026.
    expect(screeningState({ result: "clear", screenedAt: "2025-11-25T23:30:00Z" }, today)).toBe("clear");
    expect(screeningState({ result: "clear", screenedAt: new Date("2025-11-25T23:30:00Z") }, today)).toBe("clear");
    // 01:59 in summer time (UTC+2) is the day before in UTC too: 26.06.2025 in Prague.
    expect(screeningState({ result: "clear", screenedAt: "2025-06-25T23:59:00Z" }, "2026-06-26")).toBe("clear");
    expect(screeningState({ result: "clear", screenedAt: "2025-11-25T22:59:00Z" }, today)).toBe("due");
  });

  it("keeps a match or a possible match whatever its age: nobody has cleared it", () => {
    expect(screeningState({ result: "match", screenedAt: "2020-01-01T00:00:00Z" }, today)).toBe("match");
    expect(screeningState({ result: "possible_match", screenedAt: "2026-11-20T00:00:00Z" }, today)).toBe("possible_match");
  });

  it("is not screened with no screening, no date or a result the rules do not know", () => {
    expect(screeningState(null, today)).toBe("none");
    expect(screeningState(undefined, today)).toBe("none");
    expect(screeningState({ result: "", screenedAt: null }, today)).toBe("none");
    expect(screeningState({ result: "clear", screenedAt: null }, today)).toBe("none");
    expect(screeningState({ result: "ok", screenedAt: "2026-11-20T00:00:00Z" }, today)).toBe("none");
  });

  it("is due again within the year once the clear result was taken off by a rename or another VAT number (Test Council S2-14)", () => {
    expect(screeningState({ result: "", screenedAt: "2026-11-02T09:00:00Z" }, today)).toBe("due");
  });

  it("is read the most pressing first: a match, a possible match, not screened, due, clear", () => {
    expect(SCREENING_STATE_ORDER).toEqual(["match", "possible_match", "none", "due", "clear"]);
    expect(["match", "possible_match"].every((s) => isScreeningHit(s as never))).toBe(true);
    expect(["none", "due"].every((s) => isUnscreened(s as never))).toBe(true);
    expect(isScreeningHit("clear") || isUnscreened("clear")).toBe(false);
  });
});

describe("a change of a company that makes its clear screening due again (Test Council S2-14)", () => {
  const clear = { screeningResult: "clear", companyName: "ABC Trading Ltd", dic: "CZ12345678" };

  it("is a new name or another VAT number in place of the one it had", () => {
    expect(screeningLapses(clear, { companyName: "XYZ Holding Ltd" })).toBe(true);
    expect(screeningLapses(clear, { dic: "CZ87654321" })).toBe(true);
    expect(screeningLapses(clear, { companyName: "ABC Trading Ltd", dic: "SK2020123456" })).toBe(true);
  });

  it("is not the same name written another way, a VAT number added or the same one sent again", () => {
    expect(screeningLapses(clear, { companyName: "  abc trading ltd. " })).toBe(false);
    expect(screeningLapses({ ...clear, companyName: "Novák s.r.o." }, { companyName: "Novak s. r. o." })).toBe(false);
    expect(screeningLapses(clear, { dic: "CZ 1234 5678" })).toBe(false);
    expect(screeningLapses({ ...clear, dic: "" }, { dic: "CZ12345678" })).toBe(false);
    expect(screeningLapses(clear, {})).toBe(false);
  });

  it("is another VAT number typed in after the one it had was taken off, not the same one", () => {
    const cleared = { ...clear, dic: "", screenedDic: "CZ12345678" };
    expect(screeningLapses(cleared, { dic: "CZ87654321" })).toBe(true);
    expect(screeningLapses(cleared, { dic: "cz 12345678" })).toBe(false);
    expect(screeningLapses(cleared, {})).toBe(false);
  });

  it("leaves a match, a possible match and a company never screened as they are", () => {
    for (const screeningResult of ["match", "possible_match", ""]) expect(screeningLapses({ ...clear, screeningResult }, { companyName: "XYZ Holding Ltd" })).toBe(false);
  });

  it("tells a screening due again for a change of the company from one due for its age (Review money minor 14)", () => {
    expect(screeningChangedSince({ result: "", screenedAt: "2026-11-02T09:00:00Z" })).toBe(true);
    expect(screeningChangedSince({ result: "clear", screenedAt: "2024-01-01T09:00:00Z" })).toBe(false);
    expect(screeningChangedSince({ result: "", screenedAt: null })).toBe(false);
    expect(screeningChangedSince(null)).toBe(false);
  });

  it("reads a country by its code, a blank one as CZ, as the Customer Database does (Review money minor 11)", () => {
    expect(screeningCountry(" de ")).toBe("DE");
    expect(screeningCountry("")).toBe("CZ");
    expect(screeningCountry("CZ")).toBe(screeningCountry(" "));
  });
});

describe("a name typed by hand, as a screening finds it again (Test Council S2-Q3, Review money M2)", () => {
  it("is trimmed, its spaces as one and in lower case - nothing else: a name written another way is another name", () => {
    expect(screeningNameKey("  Ningbo   Tools Co., LTD. ")).toBe("ningbo tools co., ltd.");
    expect(screeningNameKey("Ningbo Tools")).toBe("ningbo tools");
    expect(screeningNameKey("Ningbo Tools Co Ltd")).not.toBe(screeningNameKey("Ningbo Tools Co., Ltd."));
  });

  it("is a hit only for a match or a possible match, whatever else a reader keeps", () => {
    expect(isScreeningHit("changed")).toBe(false);
    expect(isScreeningHit("unread")).toBe(false);
    expect(isScreeningHit("match")).toBe(true);
  });
});

describe("the names a company had before", () => {
  it("keeps the name it leaves, each once, and adds nothing for the same name", () => {
    expect(formerNamesAfter([], "Alfa s.r.o.", "Beta s.r.o.")).toEqual(["Alfa s.r.o."]);
    expect(formerNamesAfter(["Alfa s.r.o."], "Beta s.r.o.", "Gama s.r.o.")).toEqual(["Alfa s.r.o.", "Beta s.r.o."]);
    expect(formerNamesAfter(["Alfa s.r.o."], "ALFA  s.r.o.", "Gama s.r.o.")).toBeUndefined();
    expect(formerNamesAfter([], "Alfa s.r.o.", " alfa   S.R.O.")).toBeUndefined();
  });
});

describe("recording a screening", () => {
  it("is open to everyone, with the lists that were checked", () => {
    expect(screeningRefusal({ result: "clear", lists: "EU, UN, OFAC" }, "", false)).toBeNull();
    expect(screeningRefusal({ result: "clear", lists: "  " }, "", false)).toEqual({ refused: "Say which lists were checked, e.g. EU, UN, OFAC." });
    expect(screeningRefusal({ result: "fine", lists: "EU" }, "", false)).toMatchObject({ refused: expect.stringContaining("what the screening found") });
  });

  it("asks who or what matched for a match or a possible match", () => {
    expect(screeningRefusal({ result: "match", lists: "EU" }, "clear", false)).toEqual({ refused: "Say who or what matched, and on which list." });
    expect(screeningRefusal({ result: "possible_match", lists: "OFAC", note: "Same name as an SDN entry" }, "clear", false)).toBeNull();
  });

  it("sets a party that matched back to clear only by a manager, with the reason", () => {
    expect(screeningRefusal({ result: "clear", lists: "EU" }, "match", false)).toEqual({ denied: "Its last screening found a match: only a manager sets it back to clear." });
    expect(screeningRefusal({ result: "clear", lists: "EU", note: "x" }, "possible_match", false)).toMatchObject({ denied: expect.stringContaining("a possible match") });
    expect(screeningRefusal({ result: "clear", lists: "EU" }, "possible_match", true)).toMatchObject({ refused: expect.stringContaining("why it is clear after all") });
    expect(screeningRefusal({ result: "clear", lists: "EU", note: "Other company, other address" }, "match", true)).toBeNull();
    // A match recorded again on a party that matched needs no manager.
    expect(screeningRefusal({ result: "match", lists: "EU", note: "Still listed" }, "match", false)).toBeNull();
  });

  it("keeps the lists and the note short", () => {
    expect(screeningRefusal({ result: "clear", lists: "x".repeat(201) }, "", false)).toMatchObject({ refused: expect.stringContaining("200") });
    expect(screeningRefusal({ result: "clear", lists: "EU", note: "x".repeat(501) }, "", false)).toMatchObject({ refused: expect.stringContaining("500") });
  });
});
