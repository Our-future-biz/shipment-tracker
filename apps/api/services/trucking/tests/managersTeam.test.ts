import { describe, expect, it } from "vitest";
import { AWAY_SOON_WORKING_DAYS, HIGH_LOAD_FACTOR, type AbsenceFact } from "../../../lib/cockpitPeopleRules";
import type { ConsignmentListItem } from "../interfaces/interfaces";
import type { ConsignmentSignal, ConsignmentSignalKind } from "../lib/consignmentSignals";
import type { JobPeople, JudgedConsignment } from "../lib/managersCockpit";
import { managersLimits } from "../lib/managersLimits";
import { awayUncovered, teamOf, type TeamReads } from "../lib/managersTeam";

describe("the limits the Team tab and the Cockpit say", () => {
  it("are the people rules' own: the high load factor and how far ahead an absence counts", () => {
    expect(managersLimits()).toMatchObject({ highLoadFactor: HIGH_LOAD_FACTOR, awaySoonDays: AWAY_SOON_WORKING_DAYS });
  });
});

// Trucking → Managers, the Team tab (Council Outlay 16, step 8): whose a consignment is and what each figure counts.
// Wed 18 Nov 2026; Tue 17 Nov is a Czech public holiday.

const CLOCK = { today: "2026-11-18", holidays: [] as string[] };
const JANA = "jana@firma.cz";
const PETR = "petr@firma.cz";
const signal = (kind: ConsignmentSignalKind, urgent = false): ConsignmentSignal => ({ kind, text: kind, urgent, since: null });

/** A consignment on a job of its own, unless `shipmentId` says otherwise. */
const of = (ref: string, people: Partial<JobPeople> | undefined, over: Partial<ConsignmentListItem> = {}, signals: ConsignmentSignal[] = []): JudgedConsignment => ({
  item: { id: ref, ref, shipmentId: `job-${ref}`, jobNumber: `J-${ref}`, scope: "FTL", status: "BOOKED", customerName: "Alfa", haulierName: null, pickupDate: "2026-11-18", promisedDate: null, marginApproved: false, createdAt: "2026-11-18T08:00:00Z", ...over } as ConsignmentListItem,
  signals,
  ...(people && { people: { handledBy: "", holidayCover: "", ...people } }),
});
const team = (consignments: JudgedConsignment[], over: Partial<TeamReads> = {}) =>
  teamOf({ consignments, inView: () => false, touched: new Map(), absences: [], userIds: new Map([[JANA, "u-jana"], [PETR, "u-petr"]]), ...over }, CLOCK);
const absence = (over: Partial<AbsenceFact> = {}): AbsenceFact => ({ email: JANA, fromDate: "2026-11-16", toDate: "2026-11-20", hasCover: false, ...over });

describe("whose a consignment is", () => {
  it("is the Handled By's of its job, read by e-mail; nobody's are a row of their own, after anyone with as many", () => {
    const { people } = team([of("A", { handledBy: "Jana@Firma.cz — Jana" }), of("B", { handledBy: JANA }, { scope: "LTL" }), of("C", {}), of("D", { handledBy: "old@firma.cz" })]);
    // The address names them by their user id; who is no user by a code, never by the e-mail (Owl Council 4, K37).
    expect(people.map((p) => p.key)).toEqual(["u-jana", expect.stringMatching(/^x-[0-9a-f]{16}$/), "nobody"]);
    expect(people.map((p) => [p.handledBy, p.consignments, p.ftl, p.ltl, p.isUser])).toEqual([
      [JANA, 2, 1, 1, true],
      ["old@firma.cz", 1, 1, 0, false],
      ["", 1, 1, 0, null],
    ]);
  });

  it("is said of no one when Shipments no longer has the job", () => {
    expect(team([of("A", undefined), of("B", { handledBy: JANA })])).toMatchObject({ withoutJob: 1, people: [{ handledBy: JANA }] });
  });

  it("is nobody's work once ready to bill, but stays on the person's row while the Cockpit's cards hold it", () => {
    const done = { status: "READY_TO_BILL" as const };
    const { people } = team([of("A", { handledBy: JANA }, done, [signal("notice")]), of("B", { handledBy: PETR }, done)]);
    expect(people).toMatchObject([{ handledBy: JANA, consignments: 0, attention: 1, jobs: [] }]);
  });
});

describe("the figures", () => {
  it("are the Cockpit's: its cards and tiles; a job nobody handles is urgent by itself", () => {
    const { people } = team([
      of("A", { handledBy: JANA }, {}, [signal("no_haulier", true), signal("order_changed")]),
      of("B", { handledBy: JANA }, {}, [signal("haulier_not_confirmed")]),
      of("C", { handledBy: JANA }, {}, [signal("exception_open", true), signal("pod_missing")]),
      of("D", {}),
    ]);
    expect(people).toMatchObject([
      { handledBy: JANA, urgent: 2, attention: 1, noTruck: 1, haulier: 1, exceptions: 1, podMissing: 1 },
      { handledBy: "", urgent: 1, attention: 0 },
    ]);
  });

  it("count the pick-ups by the Consignments list's views", () => {
    const inView: TeamReads["inView"] = (c, view) => (view === "pickupToday" ? c.item.ref === "A" : c.item.ref !== "A");
    expect(team([of("A", { handledBy: JANA }), of("B", { handledBy: JANA }), of("C", { handledBy: JANA })], { inView }).people[0]).toMatchObject({ pickupToday: 1, pickupNext: 2 });
  });

  it("count what nobody of ours changed for five working days, the booking included", () => {
    // Wed 11 → Wed 18: Thu, Fri, Mon, Wed = 4 working days (Tue a holiday). Tue 10: 5.
    const old = { createdAt: "2026-11-02T08:00:00Z" };
    const touched = new Map([["A", new Date("2026-11-11T08:00:00Z")], ["B", new Date("2026-11-10T08:00:00Z")]]);
    const rows = [of("A", { handledBy: JANA }, old), of("B", { handledBy: JANA }, old), of("never", { handledBy: JANA }, old), of("new", { handledBy: JANA })];
    expect(team(rows, { touched }).people[0]!.notTouched).toBe(2);
    expect(team(rows, { touched: null }).people[0]!.notTouched).toBeNull();
  });

  it("mark a load of more than 1.5 times the median, never nobody's", () => {
    const n = (email: string, count: number) => Array.from({ length: count }, (_, i) => of(`${email}${i}`, { handledBy: email }));
    const { people } = team([...n("a@x", 4), ...n("b@x", 2), ...n("c@x", 2), ...n("", 9)]);
    expect(people.map((p) => [p.handledBy, p.highLoad])).toEqual([["", false], ["a@x", true], ["b@x", false], ["c@x", false]]);
    expect(team([...n("a@x", 9), ...n("b@x", 1), ...n("", 1)]).people.some((p) => p.highLoad)).toBe(false);
  });
});

describe("the jobs to hand over", () => {
  it("are each listed once, the earliest pick-up first, with their people as stored", () => {
    const same = { shipmentId: "J1", jobNumber: "CZ1" };
    const { people } = team([of("B", { handledBy: " Jana@firma.cz" }, { ...same, pickupDate: "2026-11-20" }), of("C", { handledBy: JANA, holidayCover: PETR }, { pickupDate: "2026-11-19" }), of("A", { handledBy: " Jana@firma.cz" }, { ...same, pickupDate: "2026-11-18" })]);
    expect(people[0]).toMatchObject({ jobs: [{ id: "J1", jobNumber: "CZ1", handledBy: " Jana@firma.cz", holidayCover: "" }, { id: "job-C", holidayCover: PETR }] });
  });

  it("are all listed, past what one hand-over takes: which of them it changes is known only once its people are chosen", () => {
    expect(team(Array.from({ length: 203 }, (_, i) => of(`N${i}`, { handledBy: JANA }))).people[0]!.jobs).toHaveLength(203);
  });
});

describe("a Holiday Cover", () => {
  it("is counted by job, not for one's own, and has a row without work of their own", () => {
    const { people } = team([of("A", { handledBy: JANA, holidayCover: PETR }, { shipmentId: "J1" }), of("B", { handledBy: JANA, holidayCover: PETR }, { shipmentId: "J1" }), of("C", { handledBy: JANA, holidayCover: JANA })]);
    expect(people.map((p) => [p.handledBy, p.consignments, p.covers])).toEqual([[JANA, 3, 0], [PETR, 0, 1]]);
  });
});

describe("who is away", () => {
  const rows = [of("A", { handledBy: JANA }), of("B", { handledBy: JANA, holidayCover: PETR }), of("C", { handledBy: JANA, holidayCover: "gone@firma.cz" }), of("D", { handledBy: PETR })];

  it("is told with the jobs nobody covers: a cover who is no user covers nobody", () => {
    const absences = [absence()];
    expect(team(rows, { absences }).people).toMatchObject([{ handledBy: JANA, awayUntil: "2026-11-20", awayFrom: null, uncovered: 2 }, { handledBy: PETR, awayUntil: null, uncovered: 0 }, { handledBy: "gone@firma.cz" }]);
    expect(awayUncovered(rows, { absences, userIds: new Map([[JANA, "u-jana"], [PETR, "u-petr"]]) }, CLOCK)).toEqual({ people: 1, jobs: 2 });
  });

  it("is told up to two working days ahead while the absence names no cover", () => {
    const soon = (over: Partial<AbsenceFact>) => team([of("A", { handledBy: JANA })], { absences: [absence({ fromDate: "2026-11-20", toDate: "2026-11-27", ...over })] }).people[0];
    expect(soon({})).toMatchObject({ awayUntil: null, awayFrom: "2026-11-20", uncovered: 1 });
    expect(soon({ hasCover: true })).toMatchObject({ awayFrom: null, uncovered: 0 });
    expect(soon({ fromDate: "2026-11-23" })).toMatchObject({ awayFrom: null, uncovered: 0 });
  });

  it("is not the person whose Holiday Cover is away: they are at work", () => {
    expect(team([of("A", { handledBy: JANA, holidayCover: PETR })], { absences: [absence({ email: PETR })] }).people[0]).toMatchObject({ handledBy: JANA, uncovered: 0 });
  });

  it("is not asked of a job with nothing in work", () => {
    expect(awayUncovered([of("A", { handledBy: JANA }, { status: "CANCELLED" })], { absences: [absence()], userIds: null }, CLOCK)).toEqual({ people: 0, jobs: 0 });
  });
});
