import { describe, expect, it } from "vitest";
import type { TruckingTeamPerson } from "@/hooks/useTruckingManagersTeam";
import { namesOf } from "@/lib/personNames";
import { handOverJobs, handOverLabel, handOverNote, highLoadHint, teamRows, uncoveredText } from "./team";
import type { Limits } from "./limits";

describe("the high load pill", () => {
  it("says the server's factor, and no number before the first answer", () => {
    expect(highLoadHint({ highLoadFactor: 2 } as Limits)).toBe("More consignments in work than 2 times the team's median");
    expect(highLoadHint(null)).not.toMatch(/\d/);
  });
});

const person = (over: Partial<TruckingTeamPerson> = {}): TruckingTeamPerson => ({
  key: "u-jana",
  handledBy: "jana@firma.cz",
  isUser: true,
  consignments: 3,
  ftl: 2,
  ltl: 1,
  urgent: 0,
  attention: 0,
  noTruck: 0,
  haulier: 0,
  exceptions: 0,
  podMissing: 0,
  pickupToday: 0,
  pickupNext: 0,
  notTouched: 0,
  covers: 0,
  jobs: [],
  highLoad: false,
  awayUntil: null,
  awayFrom: null,
  uncovered: 0,
  ...over,
});
const names = namesOf([{ email: "jana@firma.cz", displayName: "Jana Malá" }]);

it("a row keeps the e-mail behind the name for the hover, never the user id (S29-1135)", () => {
  const shown = teamRows([person({ key: "8c1f0000-0000-4000-8000-000000000001", handledBy: "jana@firma.cz" }), person({ handledBy: "petr@firma.cz" }), person({ key: "nobody", handledBy: "" })], names);
  expect(shown.map((r) => [r.name, r.email])).toEqual([["Jana Malá", "jana@firma.cz"], ["petr@firma.cz", ""], ["Nobody", ""]]);
});

const row = (over: Partial<TruckingTeamPerson> = {}) => teamRows([person(over)], names)[0]!;

describe("a row of the Team tab", () => {
  it("is called by name and opens the Cockpit narrowed to the person, nobody too", () => {
    expect(row()).toMatchObject({ name: "Jana Malá", scopes: "FTL 2 · LTL 1", href: "/trucking/managers?person=u-jana" });
    expect(row({ key: "nobody", handledBy: "", isUser: null, ltl: 0 })).toMatchObject({ key: "nobody", name: "Nobody", nobody: true, scopes: "FTL 2", href: "/trucking/managers?person=nobody" });
  });

  it("leads nowhere for who only stands in as a Holiday Cover", () => {
    const none = { consignments: 0, ftl: 0, ltl: 0 };
    expect(row({ ...none, covers: 1 }).href).toBeNull();
    // Nothing in work any more, and still on a card.
    expect(row({ ...none, attention: 1 }).href).not.toBeNull();
  });

  it("says until when, or from when, somebody is away, and who is not covered", () => {
    expect(row({ awayUntil: "2026-12-28", uncovered: 1 })).toMatchObject({ away: "away until 28.12.", notCovered: "no cover on 1 job" });
    expect(row({ awayFrom: "2026-12-22", uncovered: 3 })).toMatchObject({ away: "away from 22.12.", notCovered: "no cover on 3 jobs" });
    const rows = teamRows([person({ awayUntil: "2026-12-28", uncovered: 1 }), person({ handledBy: "petr@firma.cz", awayUntil: "2026-12-24" })], names);
    expect(uncoveredText(rows)).toBe("Jana Malá away until 28.12., no cover on 1 job");
  });
});

describe("the hand-over of a row", () => {
  it("says which jobs it lists, and when there are more", () => {
    expect([handOverLabel(1), handOverLabel(4)]).toEqual(["Hand over the 1 job…", "Hand over all 4 jobs…"]);
    const job = { id: "s", jobNumber: "CZ1", handledBy: "", holidayCover: "" };
    expect(handOverNote(row(), { jobs: [job], total: 1 })).toBe("The jobs Jana Malá handles that have a consignment in work; other jobs are handed over on Shipments → Managers.");
    expect(handOverNote(row({ handledBy: "" }), { jobs: [job], total: 203 })).toContain("The jobs with nobody in Handled By that have a consignment in work; other jobs are handed over on Shipments → Managers. The first 200 of 203");
  });

  it("takes at most 200, and for the chosen people only those it changes, so the rest can follow", () => {
    const all = Array.from({ length: 203 }, (_, i) => ({ id: `s${i}`, jobNumber: `CZ${i}`, handledBy: "jana@firma.cz", holidayCover: i < 200 ? "petr@firma.cz" : "" }));
    expect(handOverJobs(all, null)).toMatchObject({ total: 203, jobs: { length: 200 } });
    const left = handOverJobs(all, { handledBy: null, holidayCover: "petr@firma.cz" });
    expect([left.total, left.jobs.map((j) => j.id)]).toEqual([3, ["s200", "s201", "s202"]]);
    expect(handOverJobs(all.slice(0, 2), { handledBy: null, holidayCover: "petr@firma.cz" }).jobs).toHaveLength(2);
  });
});
