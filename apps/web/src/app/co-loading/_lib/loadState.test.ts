import { describe, expect, it } from "vitest";
import { CANCELLED_STATUS } from "@/lib/enums";
import {
  departureChecks,
  departureMarksWords,
  linkWords,
  markWords,
  departurePlan,
  setBackAtd,
  offSailingWords,
  shortShippedAsks,
  shortShippedWords,
  markTargets,
  type DepartureChoices,
  type DepartureRead,
  departureAsks,
  departureDayOf,
  departureIds,
  differingAtds,
  isLeaving,
  isSetBack,
  knownScreeningHits,
  LOAD_STATE_LABEL,
  LOAD_STATES,
  loadStateOf,
  markCounts,
  marksAllowed,
  marksLine,
  moveWords,
  notSailedWords,
  takeOffWords,
  notSailingWith,
  notYoursWords,
  offSailingAnswerFor,
  offSailingGiven,
  removalNeedsReason,
  replaceWords,
  stagePick,
  goAheadHolds,
  unmarkedCount,
} from "./loadState";

const rows = [
  { counted: true, loadState: "loaded" },
  { counted: true, loadState: "loaded" },
  { counted: true, loadState: "short_shipped" },
  { counted: true, loadState: "in_hub" },
  { counted: true },
  // Cancelled: listed, not counted.
  { counted: false, loadState: "booked" },
];

describe("a shipment's mark in its box (Owl Council 2, L1)", () => {
  it("is one of four, the server's own, and Booked when none is known", () => {
    expect(LOAD_STATES.map((s) => LOAD_STATE_LABEL[s])).toEqual(["Booked", "In hub", "Loaded", "Short-shipped"]);
    expect(loadStateOf({ loadState: "short_shipped" })).toBe("short_shipped");
    expect(loadStateOf({ loadState: "sunk" })).toBe("booked");
    expect(loadStateOf(undefined)).toBe("booked");
  });

  it("counts the counted shipments nobody has yet said sailed or stayed", () => {
    expect(unmarkedCount(rows)).toBe(2);
    expect(markCounts(rows)).toEqual({ booked: 1, in_hub: 1, loaded: 2, short_shipped: 1 });
    expect(marksLine(rows)).toBe("2 loaded · 1 short-shipped · 1 in hub · 1 booked");
    expect(marksLine([])).toBe("");
  });
});

describe("picking a sailing's stage", () => {
  const user = { unmarked: 0, isManager: false };

  it("asks for a word about the unmarked shipments when the sailing leaves", () => {
    expect(stagePick({ stage: "closed" }, "departed", { ...user, unmarked: 2 })).toEqual({ kind: "confirm", unmarked: 2 });
    expect(stagePick({ stage: "open" }, "arrived", { ...user, unmarked: 1 })).toEqual({ kind: "confirm", unmarked: 1 });
    expect(stagePick({ stage: "closed" }, "departed", user)).toEqual({ kind: "set" });
  });

  it("simply sets a stage before leaving, and a later one after", () => {
    expect(stagePick({ stage: "open" }, "closed", { ...user, unmarked: 5 })).toEqual({ kind: "set" });
    expect(stagePick({ stage: "closed" }, "open", { ...user, unmarked: 5 })).toEqual({ kind: "set" });
    expect(stagePick({ stage: "departed" }, "arrived", { ...user, unmarked: 5 })).toEqual({ kind: "set" });
  });

  it("leaves setting a sailing that has left back to a manager or an admin", () => {
    expect(stagePick({ stage: "departed" }, "closed", user)).toEqual({ kind: "denied", why: "This sailing is set to Departed: only managers and admins set it back." });
    expect(stagePick({ stage: "devanned" }, "arrived", user)).toMatchObject({ kind: "denied" });
    expect(stagePick({ stage: "departed" }, "closed", { ...user, isManager: true })).toEqual({ kind: "set" });
  });
});

describe("taking a shipment off a sailing", () => {
  it("asks why once the sailing is closed for cargo or has left", () => {
    expect([{ stage: "open" }, {}, { stage: "closed" }, { stage: "departed" }, { stage: "devanned" }].map(removalNeedsReason)).toEqual([false, false, true, true, true]);
  });
});

describe("what a move to another sailing did (Owl Council 2, L4)", () => {
  it("says how many moved and where, and what went with them", () => {
    expect(moveWords({ moved: 3, copied: 3, leftMasterJob: 2, notes: [] }, "WEEK 52")).toEqual({ done: "3 shipments moved to WEEK 52 · vessel and dates written to 3 · 2 taken off the old Master Job", notes: [] });
    expect(moveWords({ moved: 1, copied: 0, leftMasterJob: 0, notes: [] }, "")).toEqual({ done: "1 shipment moved", notes: [] });
  });

  it("hands on what was not done, each sentence by itself", () => {
    const notes = ["CZLCL00000002: the new sailing's vessel and dates were not written - Only its Person in Charge changes it."];
    expect(moveWords({ moved: 2, copied: 1, leftMasterJob: 0, notes }, "WEEK 52").notes).toEqual(notes);
  });

  it("says a link and a mark the same way: what was done, and what was not, each sentence to be read (Review R1-m5)", () => {
    expect(linkWords({ notes: ["CZLCL00000301: its ATD was not written."] }, 2, "WEEK 51")).toEqual({ done: "Linked 2 shipments to WEEK 51", notes: ["CZLCL00000301: its ATD was not written."] });
    expect(linkWords({ filled: 2 }, 3, "WEEK 51").done).toBe("Linked 3 shipments to WEEK 51 · empty vessel and dates filled in on 2");
    expect(linkWords({}, 1, "WEEK 51")).toEqual({ done: "Linked 1 shipment to WEEK 51", notes: [] });
    expect(markWords({ marked: 2, leftMasterJob: 1, notes: ["n"] } as { leftMasterJob: number; notes: string[] }, "short_shipped", "2 shipments")).toEqual({ done: "2 shipments marked Short-shipped · 1 taken off the Master Job", notes: ["n"] });
    expect(markWords({ leftMasterJob: 0 }, "loaded", "CZLCL00000301")).toEqual({ done: "CZLCL00000301 marked Loaded", notes: [] });
  });
});

describe("Departed's dialog and a set-back (Test Council S1-01, S1-02, S1-08, S1-12)", () => {
  it("opens for every stage the sailing leaves by, and for a set-back of one that has left", () => {
    expect(isLeaving({ stage: "closed" }, "departed")).toBe(true);
    // Straight from Closed to Arrived or Devanned leaves too: it asks for the day as Departed does.
    expect(isLeaving({ stage: "closed" }, "arrived")).toBe(true);
    expect(isLeaving({ stage: "open" }, "devanned")).toBe(true);
    expect(isLeaving({ stage: "departed" }, "arrived")).toBe(false);
    expect(isSetBack({ stage: "arrived" }, "closed")).toBe(true);
    expect(isSetBack({ stage: "arrived" }, "departed")).toBe(false);
  });

  it("starts from the actual departure already recorded, never the planned day over it", () => {
    const none = { masterJob: null, recorded: [] };
    expect(departureDayOf({ departureDate: "2026-11-18" }, { masterJob: { actualDeparture: "2026-11-20" }, recorded: [] }, "2026-11-21")).toBe("2026-11-20");
    const three = [
      { shipmentId: "a", actualDeparture: "2026-11-19" },
      { shipmentId: "b", actualDeparture: "2026-11-20" },
      { shipmentId: "c", actualDeparture: "2026-11-20" },
    ];
    expect(departureDayOf({ departureDate: "2026-11-18" }, { masterJob: null, recorded: three }, "2026-11-21", ["a", "b", "c"])).toBe("2026-11-20");
    expect(departureDayOf({ departureDate: "2026-11-18" }, none, "2026-11-21")).toBe("2026-11-18");
    // A planned day still to come is not a day it left: today.
    expect(departureDayOf({ departureDate: "2026-11-25" }, none, "2026-11-21")).toBe("2026-11-21");
    expect(departureDayOf({ departureDate: null }, null, "2026-11-21")).toBe("2026-11-21");
  });

  it("takes the day the loaded shipments carry only when more than half of them carry it: one stale ATD is no day the box left (Review R1-m2)", () => {
    // WEEK 52: 12 loaded, one rolled in from WEEK 51 still carrying its 20.11.2026.
    const loaded = Array.from({ length: 12 }, (_, i) => `s${i}`);
    const stale = { masterJob: null, recorded: [{ shipmentId: "s0", actualDeparture: "2026-11-20" }] };
    expect(departureDayOf({ departureDate: "2026-12-08" }, stale, "2026-12-09", loaded)).toBe("2026-12-08");
    // Half is not more than half; seven of twelve is.
    const half = { masterJob: null, recorded: loaded.slice(0, 6).map((shipmentId) => ({ shipmentId, actualDeparture: "2026-12-07" })) };
    expect(departureDayOf({ departureDate: "2026-12-08" }, half, "2026-12-09", loaded)).toBe("2026-12-08");
    const most = { masterJob: null, recorded: loaded.slice(0, 7).map((shipmentId) => ({ shipmentId, actualDeparture: "2026-12-07" })) };
    expect(departureDayOf({ departureDate: "2026-12-08" }, most, "2026-12-09", loaded)).toBe("2026-12-07");
    // A shipment not marked Loaded does not count towards it.
    expect(departureDayOf({ departureDate: "2026-12-08" }, { masterJob: null, recorded: [{ shipmentId: "x", actualDeparture: "2026-11-20" }] }, "2026-12-09", ["s0"])).toBe("2026-12-08");
  });

  it("names the ATDs recorded that differ from the day typed, to replace or leave", () => {
    const recorded = { masterJob: { mczNumber: "MCZCONSOL00000030", actualDeparture: "2026-11-20" }, recorded: [{ jobNumber: "CZLCL1", actualDeparture: "2026-11-20" }, { jobNumber: "CZLCL2", actualDeparture: "2026-11-18" }] };
    expect(differingAtds(recorded, "2026-11-20")).toEqual([{ what: "CZLCL2", actualDeparture: "2026-11-18", onMasterJob: false }]);
    expect(differingAtds(recorded, "2026-11-18")).toEqual([
      { what: "Master Job MCZCONSOL00000030", actualDeparture: "2026-11-20", onMasterJob: true },
      { what: "CZLCL1", actualDeparture: "2026-11-20", onMasterJob: false },
    ]);
    expect(differingAtds(null, "2026-11-18")).toEqual([]);
  });

  it("says what Replace unticked keeps: theirs - and, for a day on the Master Job or a house on it, the Master Job unwritten (Review R1-m1)", () => {
    const day = (d: string) => d.split("-").reverse().join(".");
    expect(replaceWords([{ what: "CZLCL2", actualDeparture: "2026-11-18", onMasterJob: false }], "2026-11-20", day)).toBe("Replace the one that differs (CZLCL2 18.11.2026) with 20.11.2026 - unticked, theirs stays");
    expect(replaceWords([{ what: "CZLCL00000301", actualDeparture: "2026-11-20", onMasterJob: true }, { what: "CZLCL2", actualDeparture: "2026-11-18", onMasterJob: false }], "2026-12-08", day)).toBe(
      "Replace the 2 that differ (CZLCL00000301 20.11.2026, CZLCL2 18.11.2026) with 08.12.2026 - unticked, theirs stays and the Master Job is not written: none of its houses takes this day",
    );
  });

  it("lists the Master Job's houses that will not sail - an unmarked one sails once the rest is confirmed as loaded", () => {
    const notSailed = [
      { jobNumber: "CZLCL3", place: "short_shipped" },
      { jobNumber: "CZLCL4", place: "unmarked" },
      { jobNumber: "CZLCL5", place: "off_sailing" },
    ];
    expect(notSailingWith(notSailed, true).map((h) => h.jobNumber)).toEqual(["CZLCL3", "CZLCL5"]);
    expect(notSailingWith(notSailed, false)).toHaveLength(3);
    expect(notSailedWords({ place: "off_sailing" })).toBe("on no sailing");
    expect(notSailedWords({ place: "other_sailing", sailing: "WEEK 52" })).toBe("on WEEK 52");
    expect(notSailedWords({ place: "short_shipped" })).toBe("short-shipped");
  });

  it("says of the houses to take off that a Short-shipped one keeps its own dates and holds nothing back (owner's decision, 29 Dec 2026)", () => {
    const short = { jobNumber: "CZLCL3", place: "short_shipped" };
    const other = { jobNumber: "CZLCL5", place: "other_sailing", sailing: "WEEK 52" };
    expect(takeOffWords([short], "MCZ30")).toEqual({
      line: "On Master Job MCZ30, not sailing in this box: CZLCL3 (short-shipped). Short-shipped, it keeps its own dates on the Master Job too.",
      tick: "Take it off the Master Job first - unticked, it stays on it",
    });
    expect(takeOffWords([short, other], "MCZ30")).toEqual({
      line: "On Master Job MCZ30, not sailing in this box: CZLCL3 (short-shipped), CZLCL5 (on WEEK 52). Through the Master Job CZLCL5 would get its ATD. Short-shipped, CZLCL3 keeps its own dates.",
      tick: "Take them off the Master Job first - unticked, the Master Job's ATD is not written",
    });
    expect(takeOffWords([other], "MCZ30").line).toContain("Through the Master Job it would get its ATD.");
  });

  it("ticks off the short-shipped houses and those on another sailing, and asks about those on no sailing, sending exactly those shown (Review R1-M2)", () => {
    const asks = departureAsks([
      { shipmentId: "s", jobNumber: "CZLCL3", place: "short_shipped" },
      { shipmentId: "w", jobNumber: "CZLCL5", place: "other_sailing", sailing: "WEEK 52" },
      { shipmentId: "n", jobNumber: "CZLCL00000320", place: "off_sailing" },
    ]);
    expect(asks.toTakeOff.map((h) => h.shipmentId)).toEqual(["s", "w"]);
    expect(asks.offSailing.map((h) => h.shipmentId)).toEqual(["n"]);
    // Not answered: nobody is taken off for being on no sailing, nor counted as sailed.
    expect(departureIds(asks, { writeAtd: true, takeOff: true, offSailing: null })).toEqual({ leaveMasterJobIds: ["s", "w"], sailedInBoxIds: [] });
    expect(departureIds(asks, { writeAtd: true, takeOff: true, offSailing: "sailed" })).toEqual({ leaveMasterJobIds: ["s", "w"], sailedInBoxIds: ["n"] });
    expect(departureIds(asks, { writeAtd: true, takeOff: false, offSailing: "take_off" })).toEqual({ leaveMasterJobIds: ["n"], sailedInBoxIds: [] });
    // No ATD written: nothing is taken off.
    expect(departureIds(asks, { writeAtd: false, takeOff: true, offSailing: "take_off" })).toEqual({ leaveMasterJobIds: [], sailedInBoxIds: [] });
    // Left on the Master Job: in neither list, so the Master Job's ATD is not written and the rest is (second review, Minor 2).
    expect(departureIds(asks, { writeAtd: true, takeOff: false, offSailing: "leave_on" })).toEqual({ leaveMasterJobIds: [], sailedInBoxIds: [] });
  });

  it("asks again about the houses on no sailing once their list is another than the one answered for (second review, Minor 3)", () => {
    const shown = [{ shipmentId: "n" }, { shipmentId: "m" }];
    const given = offSailingGiven("sailed", shown);
    expect(offSailingAnswerFor(given, shown)).toBe("sailed");
    // The same houses read in another order are the same list.
    expect(offSailingAnswerFor(given, [{ shipmentId: "m" }, { shipmentId: "n" }])).toBe("sailed");
    // A house put on the Master Job since: nobody answered for it.
    expect(offSailingAnswerFor(given, [...shown, { shipmentId: "late" }])).toBeNull();
    expect(offSailingAnswerFor(given, [{ shipmentId: "n" }])).toBeNull();
    expect(offSailingAnswerFor(null, shown)).toBeNull();
  });

  it("names in the red warning a cancelled house as cancelled, how it comes off, and that one to take off can be left on (second review, Minors 2 and 4)", () => {
    expect(notYoursWords([], { cancelled: [], takenOff: [] })).toBeNull();
    expect(notYoursWords(["CZLCL1"], { cancelled: [], takenOff: [] })).toBe("Only their Handled By or Holiday Cover, or a manager, can change CZLCL1: writing the ATD would be refused. Or untick writing the ATD to set the stage alone, or ask them.");
    expect(notYoursWords(["CZLCL00000302"], { cancelled: ["CZLCL00000302"], takenOff: [] })).toBe(
      "Only their Handled By or Holiday Cover, or a manager, can change CZLCL00000302 (cancelled, still on the Master Job): writing the ATD would be refused. A cancelled one comes off on the Master Job's page, or by its Person in Charge. Or untick writing the ATD to set the stage alone, or ask them.",
    );
    expect(notYoursWords(["CZLCL00000320", "CZLCL1"], { cancelled: [], takenOff: ["CZLCL00000320"] })).toBe(
      "Only their Handled By or Holiday Cover, or a manager, can change CZLCL00000320, CZLCL1: writing the ATD would be refused. Leave CZLCL00000320 on the Master Job instead: its ATD is then not written, the shipments in no Master Job still get it. Or untick writing the ATD to set the stage alone, or ask them.",
    );
  });
});

describe("the screening matches a manager's step counts (Review R1-m4)", () => {
  it("are the known ones whatever read says: the typed names' matches while the Customer Database is down", () => {
    expect(knownScreeningHits({ read: false, hits: 1 } as { read: boolean; hits: number })).toBe(1);
    expect(knownScreeningHits({ hits: 2 })).toBe(2);
    expect(knownScreeningHits(null)).toBe(0);
  });
});

describe("a screening match aboard (Test Council S2-Q2 (b))", () => {
  const user = { unmarked: 0, isManager: false, screeningHits: 1 };

  it("greys closing for cargo and leaving for a plain user, and asks a manager why", () => {
    expect(stagePick({ stage: "open" }, "closed", user)).toEqual({ kind: "denied", why: "A party on this sailing matched in sanctions screening: only a manager sets it to Closed for cargo, with the reason." });
    // Several parties: how many, as the server's refusal says.
    expect(stagePick({ stage: "open" }, "closed", { ...user, screeningHits: 3 })).toEqual({ kind: "denied", why: "3 parties on this sailing matched in sanctions screening: only a manager sets it to Closed for cargo, with the reason." });
    expect(stagePick({ stage: "closed" }, "departed", user)).toMatchObject({ kind: "denied" });
    expect(stagePick({ stage: "open" }, "closed", { ...user, isManager: true })).toEqual({ kind: "reason" });
    // Leaving asks in Departed's own dialog, with the reason there.
    expect(stagePick({ stage: "closed" }, "departed", { ...user, isManager: true })).toEqual({ kind: "set" });
    expect(stagePick({ stage: "closed" }, "open", user)).toEqual({ kind: "set" });
    expect(stagePick({ stage: "open" }, "closed", { ...user, screeningHits: 0 })).toEqual({ kind: "set" });
  });
});

describe("a shipment's marks once its sailing has left (Test Council S1-06)", () => {
  it("are Loaded and Short-shipped for anyone, and all four for a manager", () => {
    expect(marksAllowed({ stage: "departed" }, false)).toEqual(["loaded", "short_shipped"]);
    expect(marksAllowed({ stage: "departed" }, true)).toEqual(LOAD_STATES);
    expect(marksAllowed({ stage: "closed" }, false)).toEqual(LOAD_STATES);
  });
});

// What Departed's dialog sends and shows, worked out without React (review of system-26: the wiring tests read its source).
describe("Departed's dialog, worked out (Review R1-M2, R1-m2, R1-m10; Test Council S1-12)", () => {
  const box = [
    { shipmentId: "a", counted: true, loadState: "loaded" },
    { shipmentId: "b", counted: true, loadState: "loaded" },
    { shipmentId: "c", counted: true, loadState: "booked" },
  ];
  const read = (more: Partial<DepartureRead> = {}): DepartureRead => ({
    masterJob: { mczNumber: "MCZ1", actualDeparture: null },
    notSailed: [
      { shipmentId: "s", jobNumber: "J-S", place: "short_shipped" },
      { shipmentId: "o", jobNumber: "J-O", place: "off_sailing" },
      { shipmentId: "u", jobNumber: "J-U", place: "unmarked" },
    ],
    recorded: [],
    notYours: [],
    ...more,
  });
  const choices = (more: Partial<DepartureChoices> = {}): DepartureChoices => ({ atd: "2026-11-20", writeAtd: true, replace: false, takeOff: true, answerGiven: null, ...more });
  const plan = (departure: DepartureRead | null, more: Partial<DepartureChoices> = {}, rows = box) => departurePlan({ sailing: { departureDate: "2026-11-19" }, rows, departure, today: "2026-11-25" }, choices(more));

  it("sends exactly the houses the dialog shows, and asks its preview for the same day, ticks and houses", () => {
    const answered = plan(read(), { answerGiven: offSailingGiven("sailed", [{ shipmentId: "o" }]), replace: true });
    // The unmarked house sails once the rest is said to be loaded: it is asked about by nobody.
    expect(answered.asks.toTakeOff.map((h) => h.shipmentId)).toEqual(["s"]);
    expect(answered.send).toEqual({ markLoaded: true, unmarked: 1, actualDeparture: "2026-11-20", writeAtd: true, replaceAtd: true, leaveMasterJobIds: ["s"], sailedInBoxIds: ["o"] });
    expect(answered.preview).toEqual({ actualDeparture: "2026-11-20", markLoaded: true, replaceAtd: true, leaveMasterJobIds: ["s"], sailedInBoxIds: ["o"] });
    // No flag that would take every house off: only the ids.
    expect(answered.send).not.toHaveProperty("leaveMasterJob");
    // Unticked, the short-shipped one stays on the Master Job; answered "No", the one on no sailing comes off.
    expect(plan(read(), { takeOff: false, answerGiven: offSailingGiven("take_off", [{ shipmentId: "o" }]) }).send).toMatchObject({ leaveMasterJobIds: ["o"], sailedInBoxIds: [] });
  });

  it("replaces nothing and asks no preview while the ATD is not written, nor before the day is a whole date", () => {
    const unwritten = plan(read(), { writeAtd: false, replace: true });
    expect(unwritten.send).toMatchObject({ writeAtd: false, replaceAtd: false, leaveMasterJobIds: [], sailedInBoxIds: [] });
    expect(unwritten.preview).toBeNull();
    expect(unwritten.unanswered).toBe(false);
    expect(plan(read(), { atd: "2026-11" }).preview).toBeNull();
  });

  it("waits for an answer about the houses on no sailing, given for exactly the houses listed now (second review, Minor 3)", () => {
    expect(plan(read()).unanswered).toBe(true);
    expect(plan(read(), { answerGiven: offSailingGiven("leave_on", [{ shipmentId: "o" }]) }).unanswered).toBe(false);
    // Answered for another list: asked again, and nobody's answer is sent for the new one.
    const stale = plan(read(), { answerGiven: offSailingGiven("sailed", [{ shipmentId: "x" }]) });
    expect(stale.unanswered).toBe(true);
    expect(stale.send.sailedInBoxIds).toEqual([]);
  });

  it("offers the day the loaded shipments carry, else the planned day once it has come (Review R1-m2)", () => {
    const recorded = [
      { shipmentId: "a", jobNumber: "J-A", actualDeparture: "2026-11-18" },
      { shipmentId: "b", jobNumber: "J-B", actualDeparture: "2026-11-18" },
    ];
    expect(plan(read({ recorded }), { atd: null }).day).toBe("2026-11-18");
    expect(plan(read(), { atd: null }).day).toBe("2026-11-19");
    expect(plan(read({ recorded }), { atd: "2026-11-21" }).day).toBe("2026-11-21");
  });

  it("keeps an emptied day empty, so Set asks for it, with no preview and nothing said to differ from it", () => {
    const departure = read({ masterJob: { mczNumber: "MCZ1", actualDeparture: "2026-11-17" } });
    const emptied = plan(departure, { atd: "" });
    expect(emptied.day).toBe("");
    expect(emptied.preview).toBeNull();
    expect(departureChecks(emptied, { departure, weighed: null, isManager: false, marksReading: false, reading: false }).differing).toEqual([]);
  });

  it("holds Set while the dialog's own read is not there, but for a day typed by hand with the ATD not written", () => {
    const waits = (more: Partial<DepartureChoices>) => departureChecks(plan(null, more), { departure: null, weighed: null, isManager: false, marksReading: false, reading: false }).setWaits;
    expect(waits({})).toBe(true);
    // The day offered may not be the one recorded: it is not known.
    expect(waits({ atd: null, writeAtd: false })).toBe(true);
    expect(waits({ writeAtd: false })).toBe(false);
  });

  it("says what a set-back clears, leaves a Short-shipped house's own ATD out of it, and waits until that is read", () => {
    const recorded = [
      { shipmentId: "a", jobNumber: "J-A", actualDeparture: "2026-11-19" },
      { shipmentId: "b", jobNumber: "J-B", actualDeparture: "2026-11-18" },
      { shipmentId: "s", jobNumber: "J-S", actualDeparture: "2026-11-19" },
    ];
    const departure = read({ masterJob: { mczNumber: "MCZ1", actualDeparture: "2026-11-19" }, recorded });
    const back = (more: Partial<Parameters<typeof setBackAtd>[0]> = {}) => setBackAtd({ departureDate: "2026-11-19", departure, reading: false, failed: false, ...more });
    expect(back()).toEqual({
      toClear: ["Master Job MCZ1", "J-A"],
      kept: "J-S: Short-shipped, it keeps its own dates on the Master Job. Clear the actual departure on the shipment yourself if it is wrong.",
      line: null,
      failed: false,
      setWaits: false,
    });
    expect(back({ departure: read() })).toMatchObject({ toClear: [], kept: null, line: "No shipment carries the sailing's departure date as its actual departure.", setWaits: false });
    expect(back({ reading: true })).toMatchObject({ toClear: [], line: "Reading what the Master Job and the shipments carry…", setWaits: true });
    expect(back({ departure: null, failed: true })).toMatchObject({ toClear: [], line: null, failed: true, setWaits: true });
    // No departure date: nothing to clear, so nothing to wait for.
    expect(back({ departureDate: null, departure: null, reading: true })).toMatchObject({ toClear: [], setWaits: false });
  });

  it("warns of the houses the person may not change - never a manager - and offers to leave on one it would take off", () => {
    const p = plan(read(), { answerGiven: offSailingGiven("sailed", [{ shipmentId: "o" }]) });
    const weighed = read({ notYours: ["J-S"] });
    const user = departureChecks(p, { departure: read(), weighed, isManager: false, marksReading: false, reading: false });
    expect(user.notYoursLine).toContain("Only their Handled By or Holiday Cover, or a manager, can change J-S");
    expect(user.notYoursLine).toContain("Leave J-S on the Master Job instead");
    expect(departureChecks(p, { departure: read(), weighed, isManager: true, marksReading: false, reading: false }).notYoursLine).toBeNull();
  });

  it("names the ATDs that differ as the preview weighs them, else as the dialog's own read shows them", () => {
    const p = plan(read({ masterJob: { mczNumber: "MCZ1", actualDeparture: "2026-11-17" } }));
    const own = departureChecks(p, { departure: read({ masterJob: { mczNumber: "MCZ1", actualDeparture: "2026-11-17" } }), weighed: null, isManager: false, marksReading: false, reading: false });
    expect(own.differing).toEqual([{ what: "Master Job MCZ1", actualDeparture: "2026-11-17", onMasterJob: true }]);
    const weighed = departureChecks(p, { departure: read(), weighed: read({ differing: [] }), isManager: false, marksReading: false, reading: false });
    expect(weighed.differing).toEqual([]);
  });

  it("holds Set while the box's marks are read, and - writing the ATD - while the preview is read or a house is not answered for", () => {
    const answered = plan(read(), { answerGiven: offSailingGiven("sailed", [{ shipmentId: "o" }]) });
    const checks = (p: ReturnType<typeof plan>, more: { marksReading?: boolean; reading?: boolean } = {}) =>
      departureChecks(p, { departure: read(), weighed: null, isManager: false, marksReading: false, reading: false, ...more }).setWaits;
    expect(checks(answered)).toBe(false);
    expect(checks(answered, { reading: true })).toBe(true);
    expect(checks(answered, { marksReading: true })).toBe(true);
    expect(checks(plan(read()))).toBe(true);
    // The ATD not written: nothing of it is waited for, but the marks still are.
    const unwritten = plan(read(), { writeAtd: false });
    expect(checks(unwritten, { reading: true })).toBe(false);
    expect(checks(unwritten, { marksReading: true })).toBe(true);
  });

  it("says the box's marks only once they are read - never 'every shipment is marked' or '0 not marked' before", () => {
    expect(departureMarksWords(box, false)).toEqual({ subtitle: "1 shipment is not marked Loaded or Short-shipped yet.", now: "Now: 2 loaded · 0 short-shipped · 1 not marked." });
    expect(departureMarksWords(box.slice(0, 2), false).subtitle).toBe("Every shipment is marked Loaded or Short-shipped.");
    // An empty box has nothing marked: said as empty.
    expect(departureMarksWords([], false)).toEqual({ subtitle: "No shipment is in the box.", now: null });
    expect(departureMarksWords(null, false)).toEqual({ subtitle: "Reading the box's marks…", now: null });
    expect(departureMarksWords(null, true)).toEqual({ subtitle: "The box's marks could not be read: the server checks them when the stage is set.", now: null });
  });

  it("asks about the houses on no sailing with three answers, and how to answer for some only", () => {
    const one = offSailingWords([{ jobNumber: "J-O" }], "MCZ1");
    expect(one.question).toBe("On Master Job MCZ1 but on no sailing: J-O. Did it sail in this box?");
    expect(one.choices).toEqual([
      { value: "sailed", label: "Yes, in this box" },
      { value: "take_off", label: "No — take it off the Master Job first" },
      { value: "leave_on", label: "Leave it on the Master Job" },
    ]);
    expect(one.leaveOnNote).toBe("The Master Job's ATD is then not written: none of its houses gets it. The loaded shipments in no Master Job still do.");
    expect(one.someOnly).toBeNull();
    const two = offSailingWords([{ jobNumber: "J-O" }, { jobNumber: "J-P" }], "MCZ1");
    expect(two.question).toBe("On Master Job MCZ1 but on no sailing: J-O, J-P. Did they sail in this box?");
    expect(two.choices.map((c) => c.label)).toEqual(["Yes, in this box", "No — take them off the Master Job first", "Leave them on the Master Job"]);
    expect(two.someOnly).toBe("If only some did, choose Not yet and take the others off on the Master Job's page.");
  });
});

describe("marking shipments Short-shipped (Test Council S1-01, Review R1-M1)", () => {
  it("asks first whether to take them off the Master Job when one is on it - and while the Master Job's read has not answered", () => {
    expect(shortShippedAsks({ answered: true, onMasterJob: true })).toBe(true);
    expect(shortShippedAsks({ answered: true, onMasterJob: false })).toBe(false);
    // Still read, or failed: nobody knows they are not on it.
    expect(shortShippedAsks({ answered: false, onMasterJob: false })).toBe(true);
  });

  it("says on which Master Job they are, or that they may be on it while that is not known, and what taking them off takes back", () => {
    const one = shortShippedWords({ several: false, masterJob: "MCZ1", failed: false });
    expect(one.subtitle).toBe("It is on the sailing's Master Job MCZ1.");
    expect(one.tick).toBe("Take it off this sailing's Master Job");
    expect(one.hint).toContain("takes back what the box gave it - its departure (ATD) too");
    expect(shortShippedWords({ several: true, masterJob: "MCZ1", failed: false }).subtitle).toBe("They are on the sailing's Master Job MCZ1.");
    // Only some of them are on it.
    const some = (count: number, of: number) => shortShippedWords({ several: true, masterJob: "MCZ1", failed: false, on: { count, of } }).subtitle;
    expect(some(1, 2)).toBe("1 of the 2 is on the sailing's Master Job MCZ1.");
    expect(some(2, 3)).toBe("2 of the 3 are on the sailing's Master Job MCZ1.");
    expect(some(2, 2)).toBe("They are on the sailing's Master Job MCZ1.");
    expect(shortShippedWords({ several: false, masterJob: null, failed: false }).subtitle).toBe("The sailing's Master Job is still being read: it may be on it.");
    expect(shortShippedWords({ several: true, masterJob: null, failed: true })).toMatchObject({ subtitle: "The sailing's Master Job could not be read: they may be on it.", tick: "Take them off this sailing's Master Job" });
  });

  it("marks the ticked ones but for the cancelled, which are named", () => {
    const linked = [{ id: "a", jobNumber: "CZ1", status: "Booked [IMP]" }, { id: "b", jobNumber: "CZ2", status: CANCELLED_STATUS }, { id: "c", jobNumber: "CZ3", status: CANCELLED_STATUS }];
    expect(markTargets(["a"], linked)).toEqual({ ids: ["a"], leftOut: null });
    expect(markTargets(["a", "b"], linked)).toEqual({ ids: ["a"], leftOut: "CZ2 is cancelled and was not marked." });
    expect(markTargets(["b", "c"], linked)).toEqual({ ids: [], leftOut: "CZ2, CZ3 are cancelled and were not marked." });
  });
});

describe("what holds a stage until a manager says why (Council Outlay 19, C1, C3)", () => {
  const user = { unmarked: 0, isManager: false };
  it("holds closing and leaving for parties nobody screened", () => {
    expect(stagePick({ stage: "open" }, "closed", { ...user, unscreened: 2 })).toEqual({ kind: "denied", why: "2 parties on this sailing were not screened, or their screening has run out: only a manager sets it to Closed for cargo, with the reason." });
    expect(stagePick({ stage: "open" }, "closed", { ...user, isManager: true, unscreened: 1 })).toEqual({ kind: "reason" });
    expect(stagePick({ stage: "closed" }, "open", { ...user, unscreened: 2 })).toEqual({ kind: "set" });
  });
  it("names what the box has no record of only as it leaves, after the matches and the unscreened", () => {
    expect(goAheadHolds({ stage: "closed" }, "departed", { screeningHits: 1, unscreened: 1, boxLacking: "the seal" })).toEqual([
      "A party on this sailing matched in sanctions screening",
      "A party on this sailing was not screened, or its screening has run out",
      "The box has no record of the seal",
    ]);
    // Dangerous goods nobody named hold both, after the unscreened (C4).
    expect(stagePick({ stage: "open" }, "closed", { ...user, dangerousUnnamed: 1 })).toEqual({ kind: "denied", why: "A dangerous shipment has no UN number and class: only a manager sets it to Closed for cargo, with the reason." });
    expect(goAheadHolds({ stage: "closed" }, "departed", { unscreened: 1, dangerousUnnamed: 2, boxLacking: "the seal" }).slice(1)).toEqual(["2 dangerous shipments have no UN number and class", "The box has no record of the seal"]);
    expect(goAheadHolds({ stage: "open" }, "closed", { boxLacking: "the seal" })).toEqual([]);
    expect(goAheadHolds({ stage: "departed" }, "arrived", { unscreened: 4, boxLacking: "the seal" })).toEqual([]);
  });
});
