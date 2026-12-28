import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  EMPTY_DRAFT,
  absenceDays,
  absenceProblem,
  awaySummary,
  comingAbsences,
  coverAwayWarning,
  coverHint,
  coverMark,
  coverText,
  createRequest,
  czDay,
  draftOf,
  isAwayOn,
  isDraftChanged,
  lastDayAfter,
  typedDay,
  updateRequest,
  userIdOf,
  type UserAbsence,
} from "./absences";

const users = [
  { id: "u-jana", email: "jana@cto.cz" },
  { id: "u-petr", email: "Petr@CTO.cz" },
];

let seq = 0;
const absence = (over: Partial<UserAbsence> = {}): UserAbsence => ({
  id: `a-${++seq}`,
  userId: "u-jana",
  userName: "Jana",
  userEmail: "jana@cto.cz",
  fromDate: "2026-11-24",
  toDate: "2026-11-28",
  coverUserId: null,
  coverName: null,
  coverEmail: null,
  note: "",
  createdBy: "",
  updatedBy: "",
  createdAt: "",
  updatedAt: "",
  mayChange: true,
  ...over,
});

describe("absences: the days in words", () => {
  it("writes a day the Czech way and an absence as its first and last day", () => {
    expect(czDay("2026-11-24")).toBe("24.11.2026");
    expect(czDay("")).toBe("");
    expect(czDay(null)).toBe("");
    expect(absenceDays({ fromDate: "2026-11-24", toDate: "2026-11-28" })).toBe("24.11.2026–28.11.2026");
    expect(absenceDays({ fromDate: "2026-11-24", toDate: "2026-11-24" })).toBe("24.11.2026");
  });

  it("names the cover by name, else e-mail, else says there is none", () => {
    expect(coverText({ coverName: "Petr", coverEmail: "petr@cto.cz" })).toBe("Petr");
    expect(coverText({ coverName: " ", coverEmail: "petr@cto.cz" })).toBe("petr@cto.cz");
    expect(coverText({ coverName: null, coverEmail: null })).toBe("no cover");
  });
});

describe("absences: which are in force and which to come", () => {
  it("takes both ends in", () => {
    const a = absence();
    expect(isAwayOn(a, "2026-11-23")).toBe(false);
    expect(isAwayOn(a, "2026-11-24")).toBe(true);
    expect(isAwayOn(a, "2026-11-28")).toBe(true);
    expect(isAwayOn(a, "2026-11-29")).toBe(false);
  });

  it("lists the absences not over yet, the earliest first", () => {
    const past = absence({ fromDate: "2026-11-01", toDate: "2026-11-05" });
    const later = absence({ fromDate: "2026-12-20", toDate: "2026-12-31" });
    const now = absence({ fromDate: "2026-11-18", toDate: "2026-11-20" });
    expect(comingAbsences([later, past, now], "2026-11-19")).toEqual([now, later]);
  });

  it("says of a user the absence they are on today, else the next, else nothing", () => {
    const now = absence({ fromDate: "2026-11-18", toDate: "2026-11-20", coverUserId: "u-petr", coverName: "Petr", coverEmail: "petr@cto.cz" });
    const next = absence({ fromDate: "2026-12-20", toDate: "2026-12-31" });
    const other = absence({ userId: "u-petr", fromDate: "2026-11-19", toDate: "2026-11-19" });
    expect(awaySummary([next, now, other], "U-JANA", "2026-11-19")).toMatchObject({ now: true, text: "Away until 20.11.2026", cover: "cover: Petr", absence: now });
    expect(awaySummary([next, now], "u-jana", "2026-11-21")).toMatchObject({ now: false, text: "Away 20.12.2026–31.12.2026", cover: "no cover", absence: next });
    expect(awaySummary([now], "u-jana", "2026-11-21")).toBeNull();
    expect(awaySummary([], "u-jana", "2026-11-21")).toBeNull();
  });

  it("says no cover when the one named was deactivated since", () => {
    const left = absence({ coverUserId: "u-gone", coverName: null, coverEmail: null });
    expect(awaySummary([left], "u-jana", "2026-11-24")?.cover).toBe("no cover");
  });
});

describe("absences: the form", () => {
  it("finds the cover's id by e-mail, without regard to case", () => {
    expect(userIdOf("petr@cto.cz", users)).toBe("u-petr");
    expect(userIdOf(" JANA@cto.cz ", users)).toBe("u-jana");
    expect(userIdOf("", users)).toBeNull();
    expect(userIdOf("nobody@cto.cz", users)).toBeNull();
  });

  it("asks for both days, in order, at most a year and a day long", () => {
    const ok = { ...EMPTY_DRAFT, fromDate: "2026-11-24", toDate: "2026-11-28" };
    expect(absenceProblem(ok, "u-jana", users, "2026-11-19")).toBeNull();
    expect(absenceProblem({ ...ok, fromDate: "" }, "u-jana", users, "2026-11-19")).toBe("Pick the first day away");
    expect(absenceProblem({ ...ok, toDate: "" }, "u-jana", users, "2026-11-19")).toBe("Pick the last day away");
    expect(absenceProblem({ ...ok, toDate: "2026-11-23" }, "u-jana", users, "2026-11-19")).toBe("An absence cannot end before it starts");
    // One day is an absence too.
    expect(absenceProblem({ ...ok, toDate: "2026-11-24" }, "u-jana", users, "2026-11-19")).toBeNull();
    expect(absenceProblem({ ...ok, toDate: "2027-11-25" }, "u-jana", users, "2026-11-19")).toBe("An absence can be at most 366 days long");
    expect(absenceProblem({ ...ok, toDate: "2027-11-24" }, "u-jana", users, "2026-11-19")).toBeNull();
  });

  it("wants the cover to be another user of the company, and the note not too long", () => {
    const ok = { ...EMPTY_DRAFT, fromDate: "2026-11-24", toDate: "2026-11-28" };
    expect(absenceProblem({ ...ok, coverEmail: "petr@cto.cz" }, "u-jana", users, "2026-11-19")).toBeNull();
    expect(absenceProblem({ ...ok, coverEmail: "jana@cto.cz" }, "u-jana", users, "2026-11-19")).toBe("The cover cannot be the person who is away");
    expect(absenceProblem({ ...ok, coverEmail: "gone@cto.cz" }, "u-jana", users, "2026-11-19")).toBe("The cover must be an active user of the company");
    expect(absenceProblem({ ...ok, note: "x".repeat(501) }, "u-jana", users, "2026-11-19")).toBe("The note is too long (at most 500 characters)");
    expect(absenceProblem({ ...ok, note: "x".repeat(500) }, "u-jana", users, "2026-11-19")).toBeNull();
  });

  it("leaves the user out of one's own absence, and names them for somebody else's", () => {
    const draft = { fromDate: "2026-11-24", toDate: "2026-11-28", coverEmail: "petr@cto.cz", note: " Holiday " };
    expect(createRequest(draft, "u-jana", true, users)).toEqual({ fromDate: "2026-11-24", toDate: "2026-11-28", coverUserId: "u-petr", note: "Holiday" });
    expect(createRequest({ ...draft, coverEmail: "" }, "u-jana", false, users)).toEqual({ userId: "u-jana", fromDate: "2026-11-24", toDate: "2026-11-28", note: "Holiday" });
  });

  it("clears a cover taken away with an explicit null", () => {
    const draft = { fromDate: "2026-11-24", toDate: "2026-11-28", coverEmail: "", note: "" };
    expect(updateRequest(draft, users)).toEqual({ fromDate: "2026-11-24", toDate: "2026-11-28", coverUserId: null, note: "" });
    expect(updateRequest({ ...draft, coverEmail: "petr@cto.cz" }, users).coverUserId).toBe("u-petr");
  });

  it("fills the form from an absence", () => {
    const a = absence({ coverEmail: "petr@cto.cz", note: "Spa" });
    expect(draftOf(a)).toEqual({ fromDate: "2026-11-24", toDate: "2026-11-28", coverEmail: "petr@cto.cz", note: "Spa" });
    expect(draftOf(absence()).coverEmail).toBe("");
  });

  it("says beside the cover picker what the cover does, to the user or of them", () => {
    expect(coverHint(true, "")).toBe(
      "While you are away, each active job you handle with no Holiday Cover gets this cover as its Holiday Cover (within 15 minutes), and loses it when you are back.",
    );
    expect(coverHint(false, "Jana")).toContain("While Jana is away, each active job they handle");
    expect(coverHint(false, " ")).toContain("While this user is away");
  });
});

describe("absences: a cover who is away too (K24)", () => {
  const draft = { fromDate: "2026-11-23", toDate: "2026-11-27" };
  it("warns of the days both are away - the cover's absence cut to the one recorded", () => {
    expect(coverAwayWarning(draft, "Jana Nováková", [{ fromDate: "2026-11-20", toDate: "2026-11-24" }])).toBe(
      "Jana Nováková is away 23.11.2026–24.11.2026 too: on those days nobody stands in. Pick another cover, or record it as it is",
    );
    expect(coverAwayWarning(draft, "Jana", [{ fromDate: "2026-11-25", toDate: "2026-11-25" }, { fromDate: "2026-11-27", toDate: "2026-12-02" }])).toBe(
      "Jana is away 25.11.2026, 27.11.2026 too: on those days nobody stands in. Pick another cover, or record it as it is",
    );
    expect(coverAwayWarning(draft, " ", [{ fromDate: "2026-11-26", toDate: "2026-11-26" }])).toBe("The cover is away 26.11.2026 too: on that day nobody stands in. Pick another cover, or record it as it is");
  });
  it("says nothing when the cover is away on other days only, or the days are not picked yet", () => {
    expect(coverAwayWarning(draft, "Jana", [{ fromDate: "2026-11-16", toDate: "2026-11-22" }, { fromDate: "2026-11-28", toDate: "2026-11-30" }])).toBeNull();
    expect(coverAwayWarning(draft, "Jana", [])).toBeNull();
    expect(coverAwayWarning({ fromDate: "2026-11-23", toDate: "" }, "Jana", [{ fromDate: "2026-11-20", toDate: "2026-11-24" }])).toBeNull();
  });
});

describe("absences: days typed and days past", () => {
  const ok = { ...EMPTY_DRAFT, fromDate: "2026-11-24", toDate: "2026-11-28" };

  it("reads a day typed with or without the zeros, and keeps any other text as it is", () => {
    expect(typedDay("5.1.2027")).toBe("2027-01-05");
    expect(typedDay("05.01.2027 ")).toBe("2027-01-05");
    for (const text of ["", "5.1.27", "31.2.2027", "tomorrow"]) expect(typedDay(text)).toBe(text);
  });

  it("never sends a typed text that is no day: it says so", () => {
    expect(absenceProblem({ ...ok, toDate: "5.1.27" }, "u-jana", users, "2026-11-19")).toBe('"5.1.27" is not a date: write the last day away like 5.1.2027');
    expect(absenceProblem({ ...ok, fromDate: "2026-02-31" }, "u-jana", users, "2026-11-19")).toContain('"2026-02-31" is not a date');
  });

  it("refuses an absence all in the past, but not one begun before today, nor shortening one to past days of its own", () => {
    const past = { ...ok, fromDate: "2026-11-10", toDate: "2026-11-18" };
    expect(absenceProblem(past, "u-jana", users, "2026-11-19")).toContain("already over");
    expect(absenceProblem({ ...past, toDate: "2026-11-19" }, "u-jana", users, "2026-11-19")).toBeNull();
    expect(absenceProblem(past, "u-jana", users, "2026-11-19", absence({ fromDate: "2026-11-10" }))).toBeNull();
    expect(absenceProblem(past, "u-jana", users, "2026-11-19", absence({ fromDate: "2026-11-16" }))).toContain("already over");
    expect(absenceProblem(past, "u-jana", users, "2026-11-19", absence())).toContain("already over");
  });

  it("knows whether closing would lose something", () => {
    const a = absence({ note: "Spa" });
    expect(isDraftChanged({ ...EMPTY_DRAFT }, null)).toBe(false);
    expect(isDraftChanged({ ...EMPTY_DRAFT, toDate: "5.1." }, null)).toBe(true);
    expect(isDraftChanged(draftOf(a), a)).toBe(false);
    expect(isDraftChanged({ ...draftOf(a), note: "" }, a)).toBe(true);
  });
});

describe("absences: the cover against the users", () => {
  const covered = absence({ coverUserId: "u-petr", coverEmail: "petr@cto.cz" });

  it("lets a kept cover pass while the users are not loaded, and says why another can't", () => {
    expect(absenceProblem(draftOf(covered), "u-jana", null, "2026-11-19", covered)).toBeNull();
    expect(updateRequest(draftOf(covered), [], covered)).not.toHaveProperty("coverUserId");
    expect(updateRequest({ ...draftOf(covered), coverEmail: "" }, [], covered).coverUserId).toBeNull();
    expect(absenceProblem(draftOf(covered), "u-jana", null, "2026-11-19")).toContain("list of users is not loaded");
  });

  it("marks who is away on the same days, and closes only the absent person", () => {
    const days = { fromDate: "2026-11-23", toDate: "2026-11-25" };
    const all = [absence({ userId: "u-petr" })];
    expect(coverMark(days, "u-jana", "U-JANA", all)).toMatchObject({ disabled: true });
    expect(coverMark(days, "u-jana", "u-petr", all)).toEqual({ text: "Away too: 24.11.2026–25.11.2026", disabled: false });
    expect(coverMark({ fromDate: "2026-12-01", toDate: "2026-12-02" }, "u-jana", "u-petr", all)).toBeNull();
    expect(coverMark({ fromDate: "2026-11-23", toDate: "" }, "u-jana", "u-petr", all)).toBeNull();
  });
});

describe("absences: the last day while the first one is corrected (DA31, fault 2)", () => {
  // The draft's last day after each value the From field goes through.
  const after = (picked: string, ...froms: string[]) => froms.map((from) => lastDayAfter(from, picked));

  it("moves along with a later first day, and comes back once that one is corrected", () => {
    expect(after("2027-01-08", "2027-01-30", "2027-01-05")).toEqual(["2027-01-30", "2027-01-08"]);
  });

  it("is not left a year ahead by a date retyped part by part: 04.01. to 30.12.2026", () => {
    expect(after("2027-01-08", "2027-01-30", "2027-12-30", "2026-12-30").at(-1)).toBe("2027-01-08");
  });

  it("stays as picked while the first day is half typed, and when none is picked yet", () => {
    expect(after("2027-01-08", "3.1", "")).toEqual(["2027-01-08", "2027-01-08"]);
    expect(after("", "2027-01-30")).toEqual([""]);
    expect(after("8.1", "2027-01-30")).toEqual(["8.1"]);
  });

  it("goes by the day the user chose, not by the one the dialog moved it to, and by none after a save", () => {
    const dialog = readFileSync(join(__dirname, "../_components/AwayDialog.tsx"), "utf8");
    expect(dialog).toMatch(/onChange=\{\(fromDate\) => set\(\{ fromDate, toDate: lastDayAfter\(fromDate, pickedTo\.current\) \}\)\}/);
    // Chosen in the field, taken from the absence being changed, and forgotten with the form.
    expect(dialog.match(/pickedTo\.current = (.*);/g)).toEqual(["pickedTo.current = a.toDate;", "pickedTo.current = EMPTY_DRAFT.toDate;", "pickedTo.current = toDate;"]);
  });
});
