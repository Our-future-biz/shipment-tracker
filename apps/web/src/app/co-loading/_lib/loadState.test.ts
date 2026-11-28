import { describe, expect, it } from "vitest";
import {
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
  notSailingWith,
  notYoursWords,
  offSailingAnswerFor,
  offSailingGiven,
  removalNeedsReason,
  replaceWords,
  stagePick,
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
