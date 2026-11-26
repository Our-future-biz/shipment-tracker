import { describe, expect, it } from "vitest";
import { LOAD_STATE_LABEL, LOAD_STATES, loadStateOf, markCounts, marksLine, moveWords, removalNeedsReason, stagePick, unmarkedCount } from "./loadState";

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
