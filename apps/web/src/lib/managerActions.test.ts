import { describe, expect, it } from "vitest";
import {
  actionReasonOk,
  canHandOverAll,
  canReplaceCover,
  cutoffName,
  dismissalTitle,
  handOverAllLabel,
  handOverAllNote,
  handOverChanging,
  handOverPreview,
  handOverProblem,
  handOverRequest,
  handOverResultText,
  handOverTarget,
  handOverToast,
  handledByJobsHref,
  handledByOfAll,
  handledByWarning,
  jobsInWords,
  nextWorkingDay,
  nudgeProblem,
  nudgeToldText,
  replaceCoverLabel,
  type HandOverChoice,
  type HandOverJob,
} from "./managerActions";

const job = (over: Partial<HandOverJob> = {}): HandOverJob => ({ id: "s1", jobNumber: "CZ001", handledBy: "jan@firma.cz", holidayCover: "", ...over });
const choice = (over: Partial<HandOverChoice> = {}): HandOverChoice => ({ handledBy: "", cover: "leave", holidayCover: "", ...over });

describe("actionReasonOk", () => {
  it("asks for at least three characters, spaces not counted", () => {
    expect(actionReasonOk("ill")).toBe(true);
    expect(actionReasonOk("  ok  ")).toBe(false);
    expect(actionReasonOk("")).toBe(false);
  });

  it("takes at most five hundred, as the server does", () => {
    expect([actionReasonOk("a".repeat(500)), actionReasonOk("a".repeat(501))]).toEqual([true, false]);
  });
});

describe("handOverTarget", () => {
  it("leaves a field that was not chosen alone, and clears the cover only when asked", () => {
    expect(handOverTarget(choice())).toEqual({ handledBy: null, holidayCover: null });
    expect(handOverTarget(choice({ handledBy: " Eva@Firma.cz " }))).toEqual({ handledBy: "eva@firma.cz", holidayCover: null });
    expect(handOverTarget(choice({ cover: "clear", holidayCover: "eva@firma.cz" }))).toEqual({ handledBy: null, holidayCover: "" });
    expect(handOverTarget(choice({ cover: "set", holidayCover: "eva@firma.cz" }))).toEqual({ handledBy: null, holidayCover: "eva@firma.cz" });
    // "Set to" with nobody picked changes nothing (and is named as a problem).
    expect(handOverTarget(choice({ cover: "set" }))).toEqual({ handledBy: null, holidayCover: null });
  });
});

describe("handOverProblem", () => {
  it("wants a job, at most 200 of them, and at least one of the two fields", () => {
    expect(handOverProblem(choice({ handledBy: "eva@firma.cz" }), 0)).toBe("No job is chosen");
    expect(handOverProblem(choice({ handledBy: "eva@firma.cz" }), 201)).toBe("At most 200 jobs go in one hand-over (201 are chosen): choose fewer");
    expect(handOverProblem(choice(), 3)).toBe("Choose a new Handled By, a Holiday Cover, or both");
    expect(handOverProblem(choice({ cover: "set" }), 3)).toBe("Pick who covers, or leave the Holiday Cover as it is");
    expect(handOverProblem(choice({ handledBy: "eva@firma.cz" }), 200)).toBeNull();
    expect(handOverProblem(choice({ cover: "clear" }), 1)).toBeNull();
  });
});

describe("handOverPreview", () => {
  it("names what changes on each job, and nothing on one that is already so", () => {
    const rows = handOverPreview(
      [job(), job({ id: "s2", jobNumber: "CZ002", handledBy: "EVA@firma.cz — Eva Malá", holidayCover: "petr@firma.cz" })],
      { handledBy: "eva@firma.cz", holidayCover: "" },
    );
    expect(rows[0]).toMatchObject({ handledBy: { from: "jan@firma.cz", to: "eva@firma.cz" }, holidayCover: null });
    // An old value with a name after it is that person: not rewritten. The cover is cleared.
    expect(rows[1]).toMatchObject({ handledBy: null, holidayCover: { from: "petr@firma.cz", to: "" } });
    expect(handOverChanging(rows).map((j) => j.id)).toEqual(["s1", "s2"]);
    expect(handOverChanging(handOverPreview([job()], { handledBy: "jan@firma.cz", holidayCover: null }))).toEqual([]);
  });
});

describe("handledByOfAll", () => {
  it("is the one person every job is Handled By already, however stored - and nobody when they differ", () => {
    expect(handledByOfAll([job(), job({ id: "s2", handledBy: "JAN@firma.cz — Jan Novák" })])).toBe("jan@firma.cz");
    expect(handledByOfAll([job(), job({ id: "s2", handledBy: "eva@firma.cz" })])).toBe("");
    expect(handledByOfAll([job(), job({ id: "s2", handledBy: "" })])).toBe("");
    expect(handledByOfAll([])).toBe("");
  });
});

describe("handOverRequest", () => {
  it("leaves out a field that stays as it is, and sends \"\" to clear the cover", () => {
    expect(handOverRequest([job(), job({ id: "s2" })], { handledBy: "eva@firma.cz", holidayCover: null }, "  on holiday  ")).toMatchObject({
      shipmentIds: ["s1", "s2"],
      handledBy: "eva@firma.cz",
      reason: "on holiday",
    });
    const clearing = handOverRequest([job()], { handledBy: null, holidayCover: "" }, "back");
    expect(clearing).toMatchObject({ shipmentIds: ["s1"], holidayCover: "", reason: "back" });
    expect(clearing).not.toHaveProperty("handledBy");
  });

  it("sends the people each job had in the preview, so a job changed since is left as it is (mock test S20-123)", () => {
    expect(handOverRequest([job(), job({ id: "s2", handledBy: "petr@firma.cz", holidayCover: "eva@firma.cz" })], { handledBy: "eva@firma.cz", holidayCover: null }, "ill").shown).toEqual({
      s1: { handledBy: "jan@firma.cz", holidayCover: "" },
      s2: { handledBy: "petr@firma.cz", holidayCover: "eva@firma.cz" },
    });
  });
});

describe("handOverResultText", () => {
  it("says how many changed and how many were left", () => {
    expect(handOverResultText({ changed: 3, skipped: [] })).toBe("3 jobs handed over");
    expect(handOverResultText({ changed: 1, skipped: [{}] })).toBe("1 job handed over, 1 left as it was");
    expect(handOverResultText({ changed: 0, skipped: [{}, {}] })).toBe("No job was changed, 2 left as they were");
  });
});

describe("nextWorkingDay", () => {
  it("is tomorrow, or Monday after a Friday and over a weekend", () => {
    expect(nextWorkingDay("2026-11-18")).toBe("2026-11-19"); // Wed → Thu
    expect(nextWorkingDay("2026-11-20")).toBe("2026-11-23"); // Fri → Mon
    expect(nextWorkingDay("2026-11-21")).toBe("2026-11-23"); // Sat → Mon
    expect(nextWorkingDay("2026-12-31")).toBe("2027-01-01"); // holidays are not looked up
  });
});

describe("nudgeProblem", () => {
  const nudge = { text: "Send the SI", dueDate: "2026-11-19", handledBy: "jan@firma.cz" };
  it("wants somebody in Handled By, a text and a day from today on", () => {
    expect(nudgeProblem(nudge, "2026-11-18")).toBeNull();
    expect(nudgeProblem({ ...nudge, dueDate: "2026-11-18" }, "2026-11-18")).toBeNull();
    expect(nudgeProblem({ ...nudge, handledBy: " " }, "2026-11-18")).toBe("Name somebody in Handled By first");
    expect(nudgeProblem({ ...nudge, text: "  " }, "2026-11-18")).toBe("Say what has to be done");
    expect(nudgeProblem({ ...nudge, text: "x".repeat(301) }, "2026-11-18")).toBe("At most 300 characters");
    expect(nudgeProblem({ ...nudge, dueDate: "" }, "2026-11-18")).toBe("Say by when it has to be done");
    expect(nudgeProblem({ ...nudge, dueDate: "2026-11-17" }, "2026-11-18")).toBe("The due date has passed: choose today or a later day");
  });
});

describe("nudgeToldText", () => {
  it("names who was told", () => {
    expect(nudgeToldText(["jan@firma.cz", "eva@firma.cz"])).toBe("Told under the bell: jan@firma.cz, eva@firma.cz");
    expect(nudgeToldText(["jan@firma.cz"])).toBe("Told under the bell: jan@firma.cz");
  });
});

describe("cut-off names", () => {
  it("names the five cut-offs and leaves an unknown key as it is", () => {
    expect(cutoffName("closingDate")).toBe("Closing");
    expect(cutoffName("isfDeadline")).toBe("ISF");
    expect(cutoffName("other")).toBe("other");
    expect(dismissalTitle({ cutoff: "vgmClosing", cutoffDate: "2026-11-16" })).toBe("VGM 16.11.2026");
  });
});

describe("handledByWarning", () => {
  it("says how many active jobs the person handles, and that those stay URGENT - the covers in a sentence of their own", () => {
    expect(handledByWarning({ handledBy: 12, covers: 3 })).toBe(
      "12 active jobs name this person in Handled By: they stay URGENT on Shipments → Managers until handed over. " +
        '3 active jobs have this person as Holiday Cover: they will show "Holiday Cover is not a user" on Shipments → Managers until changed',
    );
    expect(handledByWarning({ handledBy: 1, covers: 0 })).toBe("1 active job names this person in Handled By: it stays URGENT on Shipments → Managers until handed over");
    expect(handledByWarning({ handledBy: 0, covers: 1 })).toBe('1 active job has this person as Holiday Cover: it will show "Holiday Cover is not a user" on Shipments → Managers until changed');
  });
  it("says plainly what happens to the jobs of a person who only covers - not URGENT, a signal of its own until the cover is changed (S16)", () => {
    const warning = handledByWarning({ handledBy: 0, covers: 2 });
    expect(warning).toBe('2 active jobs have this person as Holiday Cover: they will show "Holiday Cover is not a user" on Shipments → Managers until changed');
    expect(warning).not.toContain("URGENT");
    expect(warning).not.toContain("Handled By:");
  });
  it("says the master jobs that name them, which give no signal on Shipments → Managers (MJ30-0088)", () => {
    expect(handledByWarning({ handledBy: 0, covers: 0, masterHandledBy: 1, masterCovers: 0 })).toBe(
      "This person is named on 1 master job in Handled By: a manager hands them over on Shipments → Managers, Team",
    );
    expect(handledByWarning({ handledBy: 1, covers: 0, masterHandledBy: 2, masterCovers: 1 })).toBe(
      "1 active job names this person in Handled By: it stays URGENT on Shipments → Managers until handed over. " +
        "This person is named on 2 master jobs in Handled By and on 1 master job in Holiday Cover: a manager hands them over on Shipments → Managers, Team",
    );
  });
  it("says nothing when no job names them", () => {
    expect(handledByWarning({ handledBy: 0, covers: 0 })).toBeNull();
    expect(handledByWarning({ handledBy: 0, covers: 0, masterHandledBy: 0, masterCovers: 0 })).toBeNull();
  });
  it("links to the Team tab, where the person's row hands over all their jobs - and nowhere when no active job names them", () => {
    expect(handledByJobsHref(" Jan+ops@Firma.cz ", { handledBy: 2, covers: 0 })).toBe("/shipments/managers?tab=team");
    expect(handledByJobsHref("jan@firma.cz", { handledBy: 0, covers: 3 })).toBe("/shipments/managers?tab=team");
    expect(handledByJobsHref("jan@firma.cz", { handledBy: 0, covers: 0, masterHandledBy: 1, masterCovers: 0 })).toBe("/shipments/managers?tab=team");
    expect(handledByJobsHref("jan@firma.cz", { handledBy: 0, covers: 0 })).toBeNull();
  });
});

describe("handing over all of a person's jobs (X9)", () => {
  it("is offered on a person's Team row with an active job - never on the jobs nobody handles", () => {
    expect(canHandOverAll({ nobody: false, active: 3 })).toBe(true);
    expect(canHandOverAll({ nobody: true, active: 5 })).toBe(false);
    expect(canHandOverAll({ nobody: false, active: 0 })).toBe(false);
  });
  it("is labelled with how many active jobs there are", () => {
    expect(handOverAllLabel(12)).toBe("Hand over all 12 active jobs…");
    expect(handOverAllLabel(1)).toBe("Hand over the 1 active job…");
  });
  it("says whether every job is listed, or 200 of more - and that the quiet ones are among them", () => {
    const jobs = (n: number) => Array.from({ length: n }, (_, i) => i);
    expect(handOverAllNote({ jobs: jobs(3), total: 3 }, "jan@firma.cz", "")).toBe("All 3 active jobs with jan@firma.cz in Handled By, quiet ones too - not only those with a signal on the cards.");
    expect(handOverAllNote({ jobs: jobs(200), total: 240 }, "jan@firma.cz", "Sea · Import")).toBe(
      "200 of 240 active jobs with jan@firma.cz in Handled By (Sea · Import): at most 200 go in one hand-over. Hand over the rest the same way once these are done.",
    );
    // One job reads as one (mock test of 21 Nov).
    expect(handOverAllNote({ jobs: jobs(1), total: 1 }, "jan@firma.cz", "")).toBe("The one active job with jan@firma.cz in Handled By - whether or not it has a signal on the cards.");
    expect(handOverAllNote({ jobs: jobs(1), total: 1 }, "eva@firma.cz", "Air", { as: "holidayCover", changing: true })).toBe(
      "The one active job with eva@firma.cz as Holiday Cover (Air) that this changes - whether or not it has a signal on the cards.",
    );
  });
  it("says the jobs are those the chosen hand-over changes once one is chosen (n25), and of a cover by the cover (P12)", () => {
    const jobs = (n: number) => Array.from({ length: n }, (_, i) => i);
    expect(handOverAllNote({ jobs: jobs(200), total: 210 }, "jan@firma.cz", "", { changing: true })).toBe(
      "200 of 210 active jobs with jan@firma.cz in Handled By that this changes: at most 200 go in one hand-over. Hand over the rest the same way once these are done.",
    );
    expect(handOverAllNote({ jobs: jobs(0), total: 0 }, "jan@firma.cz", "Air", { changing: true })).toBe("No active job with jan@firma.cz in Handled By (Air) changes: they are all so already.");
    expect(handOverAllNote({ jobs: jobs(4), total: 4 }, "eva@firma.cz", "", { as: "holidayCover" })).toBe(
      "All 4 active jobs with eva@firma.cz as Holiday Cover, quiet ones too - not only those with a signal on the cards.",
    );
  });
});

describe("replacing a person as Holiday Cover (P12)", () => {
  it("is offered on a person's Team row who covers an active job, labelled with how many", () => {
    expect(canReplaceCover({ nobody: false, covers: 4 })).toBe(true);
    expect(canReplaceCover({ nobody: false, covers: 0 })).toBe(false);
    expect(canReplaceCover({ nobody: true, covers: 2 })).toBe(false);
    expect(replaceCoverLabel(4)).toBe("Replace as Holiday Cover on 4 jobs…");
    expect(replaceCoverLabel(1)).toBe("Replace as Holiday Cover on 1 job…");
  });
});

describe("master jobs in a hand-over", () => {
  const mj = (id: string) => job({ id, jobNumber: id, masterJob: true });
  const target = { handledBy: "eva@firma.cz", holidayCover: null };

  it("are sent apart from the jobs, with what was shown of both", () => {
    const sent = handOverRequest([job(), mj("m1")], target, " ill ");
    expect(sent).toMatchObject({ shipmentIds: ["s1"], masterJobIds: ["m1"], reason: "ill" });
    expect(Object.keys(sent.shown)).toEqual(["s1", "m1"]);
    expect(handOverRequest([job()], target, "ill")).not.toHaveProperty("masterJobIds");
  });

  it("are counted by themselves", () => {
    expect(jobsInWords([job(), mj("m1"), mj("m2")])).toBe("1 job and 2 master jobs");
    expect(jobsInWords([mj("m1")])).toBe("1 master job");
    expect(jobsInWords([])).toBe("0 jobs");
    const choice = { handledBy: "eva@firma.cz", cover: "leave", holidayCover: "" } as const;
    expect(handOverProblem(choice, 0, 1)).toBeNull();
    expect(handOverProblem(choice, 200, 200)).toBeNull();
    expect(handOverProblem(choice, 0, 201)).toContain("At most 200 master jobs");
  });

  it("are said afterwards", () => {
    const result = { changed: 0, skipped: [], masterJobsChanged: 2, masterJobsSkipped: [{}] };
    expect(handOverResultText(result)).toBe("2 master jobs handed over, 1 left as it was");
    expect(handOverToast(result)).toEqual({ tone: "success", text: "2 master jobs handed over, 1 job left as it was" });
    expect(handOverToast({ ...result, masterJobsChanged: 0 }).tone).toBe("info");
  });

  it("are offered on a Team row, for somebody with nothing else too", () => {
    expect(handOverAllLabel(12, 3)).toBe("Hand over all 12 active jobs and 3 master jobs…");
    expect(handOverAllLabel(0, 1)).toBe("Hand over the 1 master job…");
    expect(handOverAllLabel(1, 1)).toBe("Hand over all 1 active job and 1 master job…");
    expect(canHandOverAll({ nobody: false, active: 0, masterJobs: 1 })).toBe(true);
    expect(canHandOverAll({ nobody: true, active: 0, masterJobs: 1 })).toBe(false);
    expect(replaceCoverLabel(0, 2)).toBe("Replace as Holiday Cover on 2 master jobs…");
    expect(canReplaceCover({ nobody: false, covers: 0, masterCovers: 1 })).toBe(true);
  });

  it("are named in the note over the list", () => {
    const listed = { jobs: [{}, {}], total: 2, masterJobs: [{}], masterJobsTotal: 1 };
    expect(handOverAllNote(listed, "Jan", "")).toBe("All 2 active jobs with Jan in Handled By, quiet ones too - not only those with a signal on the cards. With them: the 1 master job they handle, not Done yet.");
    expect(handOverAllNote({ ...listed, jobs: [], total: 0 }, "Jan", "")).toBe("The 1 master job they handle, not Done yet. No active job with Jan.");
    expect(handOverAllNote({ jobs: [], total: 0, masterJobs: [{}], masterJobsTotal: 300 }, "Jan", "")).toContain("1 of the 300 master jobs they handle: hand over the rest");
  });
});
