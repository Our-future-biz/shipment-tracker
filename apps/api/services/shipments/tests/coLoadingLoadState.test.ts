import { describe, expect, it, vi } from "vitest";

// The box's figures rule sits beside code that names API errors; nothing here raises one.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import { boxUtilization } from "../lib/boxUtilization";
import { changeEntry, linkEntries } from "../lib/coLoadingLog";
import { isLoadState, linkMarkRefusal, loadedWithMatchRefusal, LOAD_STATE_LABEL, LOAD_STATES, loadMarkRefusal, loadStateChange, loadStateChangeWords, loadStateOf, marksLoadedOnLeaving, notMarked, removalReasonRefusal, screeningGoAheadNote, stageMoveRefusal, goAheadHolds, goAheadNote } from "../lib/coLoadingLoadState";
import { stageChange } from "../lib/coLoadingSailing";
import { sailedRows, type NoticeLink } from "../lib/coLoadingNotices";

// What really sailed (Owl Council 2, L1, C11): the mark each shipment carries in its box, and the
// rules that hang on it - leaving, the "sailed" list, a removal's reason, setting a stage back.

describe("a shipment's mark in its box", () => {
  it("is one of four, and anything else reads as Booked: the mark a link starts with", () => {
    expect(LOAD_STATES).toEqual(["booked", "in_hub", "loaded", "short_shipped"]);
    expect(LOAD_STATES.map((s) => LOAD_STATE_LABEL[s])).toEqual(["Booked", "In hub", "Loaded", "Short-shipped"]);
    expect(isLoadState("loaded")).toBe(true);
    expect(isLoadState("sunk")).toBe(false);
    expect(loadStateOf(undefined)).toBe("booked");
    expect(loadStateOf("sunk")).toBe("booked");
    expect(loadStateOf("short_shipped")).toBe("short_shipped");
  });

  it("is not yet a word about sailing while it is Booked or In hub", () => {
    expect(["booked", "in_hub", "loaded", "short_shipped", null].map(notMarked)).toEqual([true, true, false, false, true]);
  });

  it("is kept in the sailing's record and worded in its history", () => {
    expect(loadStateChange("short_shipped", 2)).toEqual({ kind: "load_state", oldAmount: null, newAmount: 2, oldNote: "", newNote: "short_shipped" });
    expect(loadStateChangeWords("loaded", 1)).toBe("1 shipment marked Loaded");
    expect(loadStateChangeWords("short_shipped", 3)).toBe("3 shipments marked Short-shipped");
    const at = new Date("2026-11-26T10:00:00Z");
    expect(changeEntry({ containerNo: 0, kind: "load_state", oldAmount: null, newAmount: "12", oldNote: "", newNote: "loaded", changedByName: "Jana Nová", changedAt: at })).toEqual({ at: at.toISOString(), by: "Jana Nová", kind: "changed", text: "12 shipments marked Loaded" });
  });

  it("stands on the box's row, with whether the shipment turned dangerous goods after it was linked", () => {
    const base = { customer: "Alfa", status: "Booked [IMP]", cancelled: false, odd: null, outOfGauge: "", temperatureControlled: "", pcs: "1", totalWeightTons: "1", totalVolumeCbm: "2", cargoDimensions: [] };
    const box = boxUtilization("40' HC", null, [
      { ...base, id: "a", jobNumber: "A", dangerous: "", loadState: "short_shipped", dangerousAtLink: false },
      { ...base, id: "b", jobNumber: "B", dangerous: "Yes", dangerousAtLink: false },
      { ...base, id: "c", jobNumber: "C", dangerous: "Yes", dangerousAtLink: true, loadState: "loaded" },
      { ...base, id: "d", jobNumber: "D", dangerous: "Yes", dangerousAtLink: null, loadState: "nonsense" },
    ], { planningPct: 85, inlandWeightKg: null, containers: 1 });
    const byJob = new Map(box.rows.map((r) => [r.jobNumber, [r.loadState, r.dangerousSinceLinked]]));
    expect(byJob.get("A")).toEqual(["short_shipped", false]);
    expect(byJob.get("B")).toEqual(["booked", true]);
    // Dangerous when it was linked, or a link that remembers nothing: no "since linked".
    expect(byJob.get("C")).toEqual(["loaded", false]);
    expect(byJob.get("D")).toEqual(["booked", false]);
    // A short-shipped one is not in the box: listed and counted apart (owner's decision, 31 Dec 2026).
    expect(box.totals.shipments).toBe(3);
    expect(box).toMatchObject({ shortShipped: 1, notCounted: 0 });
  });
});

describe("setting a sailing's stage", () => {
  const user = { unmarked: 0, markLoaded: false, isManager: false };

  it("leaves only once every counted shipment is Loaded or Short-shipped, or the rest is confirmed as loaded", () => {
    expect(stageMoveRefusal("closed", "departed", { ...user, unmarked: 2 })).toEqual({
      refused: "2 shipments are not marked Loaded or Short-shipped yet. Mark what was left behind as Short-shipped, then set the stage and confirm that the rest was loaded.",
    });
    expect(stageMoveRefusal("open", "devanned", { ...user, unmarked: 1 })).toMatchObject({ refused: expect.stringContaining("1 shipment is not marked") });
    expect(stageMoveRefusal("closed", "departed", { ...user, unmarked: 2, markLoaded: true })).toBeNull();
    expect(stageMoveRefusal("closed", "departed", user)).toBeNull();
  });

  it("asks nothing of the marks before it leaves, nor between the stages after", () => {
    expect(stageMoveRefusal("open", "closed", { ...user, unmarked: 9 })).toBeNull();
    expect(stageMoveRefusal("closed", "open", { ...user, unmarked: 9 })).toBeNull();
    expect(stageMoveRefusal("departed", "arrived", { ...user, unmarked: 9 })).toBeNull();
    expect(stageMoveRefusal("departed", "departed", { ...user, unmarked: 9 })).toBeNull();
  });

  it("does not leave while bookings of its handling agent wait, and asks nothing of them otherwise", () => {
    expect(stageMoveRefusal("closed", "departed", { ...user, isManager: true, markLoaded: true, waitingBookings: 1 })).toEqual({ refused: "This sailing has 1 booking of its handling agent waiting: accept or refuse it first." });
    expect(stageMoveRefusal("open", "closed", { ...user, waitingBookings: 1 })).toBeNull();
    expect(stageMoveRefusal("departed", "arrived", { ...user, waitingBookings: 1 })).toBeNull();
  });

  it("goes back from a stage after it has left only for a manager or an admin", () => {
    expect(stageMoveRefusal("departed", "closed", user)).toEqual({ denied: "This sailing is set to Departed: only managers and admins set it back." });
    expect(stageMoveRefusal("devanned", "arrived", user)).toEqual({ denied: "This sailing is set to Devanned: only managers and admins set it back." });
    expect(stageMoveRefusal("departed", "open", { ...user, isManager: true })).toBeNull();
  });

  it("marks the rest as loaded only when asked, and only on leaving", () => {
    expect(marksLoadedOnLeaving("closed", "departed", true)).toBe(true);
    expect(marksLoadedOnLeaving("closed", "departed", false)).toBe(false);
    expect(marksLoadedOnLeaving("open", "closed", true)).toBe(false);
    expect(marksLoadedOnLeaving("departed", "arrived", true)).toBe(false);
  });

  it("marks as loaded only as many as the dialog showed: one linked meanwhile is not marked unseen (Test Council S1-12)", () => {
    expect(stageMoveRefusal("closed", "departed", { ...user, unmarked: 3, markLoaded: true, unmarkedSeen: 2 })).toEqual({
      refused: "3 shipments are not marked Loaded or Short-shipped now, not 2 as the dialog showed: a shipment was linked or marked meanwhile. Nothing was set: read the list again.",
    });
    expect(stageMoveRefusal("closed", "departed", { ...user, unmarked: 2, markLoaded: true, unmarkedSeen: 2 })).toBeNull();
    // An older screen that says no count is judged as before.
    expect(stageMoveRefusal("closed", "departed", { ...user, unmarked: 3, markLoaded: true })).toBeNull();
  });
});

describe("a screening match aboard (Test Council S2-Q2 (b))", () => {
  const user = { unmarked: 0, markLoaded: false, isManager: false, screeningHits: 1 };

  it("holds back closing for cargo and leaving to a manager, who says why", () => {
    expect(stageMoveRefusal("open", "closed", user)).toEqual({ denied: "A party on this sailing matched in sanctions screening: only a manager sets it to Closed for cargo, with the reason." });
    expect(stageMoveRefusal("closed", "departed", { ...user, screeningHits: 2 })).toEqual({ denied: "2 parties on this sailing matched in sanctions screening: only a manager sets it to Departed, with the reason." });
    expect(stageMoveRefusal("open", "arrived", user)).toMatchObject({ denied: expect.stringContaining("only a manager sets it to Arrived") });
    expect(stageMoveRefusal("closed", "departed", { ...user, isManager: true })).toEqual({ refused: "A party on this sailing matched in sanctions screening: say why it goes ahead to Departed." });
    expect(stageMoveRefusal("closed", "departed", { ...user, isManager: true, screeningReason: "x".repeat(301) })).toEqual({ refused: "Keep the reason to 300 characters." });
    expect(stageMoveRefusal("closed", "departed", { ...user, isManager: true, screeningReason: "Cleared by compliance" })).toBeNull();
  });

  it("does not hold back anything else, nor a sailing with no match", () => {
    expect(stageMoveRefusal("closed", "open", user)).toBeNull();
    expect(stageMoveRefusal("departed", "arrived", user)).toBeNull();
    expect(stageMoveRefusal("open", "closed", { ...user, screeningHits: 0 })).toBeNull();
  });

  it("keeps the manager's reason in the sailing's record of the stage", () => {
    expect(stageChange("closed", "departed", screeningGoAheadNote(" Cleared by compliance "))).toEqual({
      change: { kind: "stage", oldAmount: null, newAmount: null, oldNote: "Closed for cargo", newNote: "Departed · screening match aboard, confirmed: Cleared by compliance" },
    });
    expect(stageChange("closed", "departed")).toMatchObject({ change: { newNote: "Departed" } });
  });
});

describe("a shipment's mark once its sailing has left (Test Council S1-06)", () => {
  it("moves between Loaded and Short-shipped for anyone, and back to Booked or In hub for managers only", () => {
    expect(loadMarkRefusal("departed", "booked", false)).toBe("This sailing is set to Departed: a shipment on it was Loaded or Short-shipped. Only managers and admins set one back to Booked.");
    expect(loadMarkRefusal("arrived", "in_hub", false)).toContain("set one back to In hub");
    expect(loadMarkRefusal("departed", "short_shipped", false)).toBeNull();
    expect(loadMarkRefusal("departed", "loaded", false)).toBeNull();
    expect(loadMarkRefusal("departed", "booked", true)).toBeNull();
    // Before it has left, every mark is anyone's.
    expect(loadMarkRefusal("closed", "booked", false)).toBeNull();
  });

  it("leaves a match Loaded on a sailing that has left to a manager, marked or linked", () => {
    const [hit, clear, unread] = [{ hits: 1, read: true }, { hits: 0, read: true }, { hits: 0, read: false }];
    expect(loadedWithMatchRefusal("departed", "loaded", false, hit)).toBe("A party on a shipment to mark matched in sanctions screening: once the sailing is set to Departed, only managers and admins mark it Loaded.");
    expect(loadedWithMatchRefusal("departed", "loaded", false, hit, "link")).toBe("A party on a shipment to link matched in sanctions screening: once the sailing is set to Departed, only managers and admins link it as Loaded.");
    expect(loadedWithMatchRefusal("departed", "loaded", false, { hits: 0, read: true, unscreened: 1, dangerousUnnamed: 1 })).toBe("Of what you mark, a party on it was never screened and its dangerous goods have no UN number and class: once the sailing is set to Departed, only managers and admins mark it Loaded.");
    expect(loadedWithMatchRefusal("closed", "loaded", false, { hits: 0, read: true, unscreened: 1 })).toBeNull();
    expect(loadedWithMatchRefusal("departed", "loaded", true, { hits: 0, read: true, unscreened: 1, dangerousUnnamed: 1 })).toBeNull();
    expect(loadedWithMatchRefusal("arrived", "loaded", false, unread, "link")).toMatch(/could not be read.*Until then only a manager links a shipment as Loaded to a sailing set to Arrived\.$/);
    for (const free of [loadedWithMatchRefusal("departed", "loaded", true, hit, "link"), loadedWithMatchRefusal("closed", "loaded", false, hit, "link"), loadedWithMatchRefusal("departed", "short_shipped", false, hit, "link"), loadedWithMatchRefusal("departed", "loaded", false, clear, "link")]) expect(free).toBeNull();
  });
});

describe("taking a shipment off a sailing", () => {
  it("needs no reason while the sailing is Open, and one from Closed for cargo on", () => {
    expect(removalReasonRefusal("open", undefined)).toBeNull();
    expect(removalReasonRefusal("closed", "  ")).toBe("This sailing is closed for cargo: say why the shipment is taken off it.");
    expect(removalReasonRefusal("departed", undefined)).toBe("This sailing is departed: say why the shipment is taken off it.");
    expect(removalReasonRefusal("departed", "Short-shipped")).toBeNull();
    expect(removalReasonRefusal("open", "x".repeat(301))).toBe("Keep the reason to 300 characters.");
  });

  it("says the reason in the sailing's history", () => {
    const link = { jobNumber: "CZLCL00000299", linkedAt: new Date("2026-11-20T08:00:00Z"), linkedByName: "Jana", linkedNote: "", removedAt: new Date("2026-11-26T09:00:00Z"), removedByName: "Eva", removedReason: "removed", movedTo: "" };
    expect(linkEntries({ ...link, removedNote: "Shipper cancelled" })[1]!.text).toBe("CZLCL00000299 removed from the sailing: Shipper cancelled");
    expect(linkEntries({ ...link, removedNote: "" })[1]!.text).toBe("CZLCL00000299 removed from the sailing");
  });
});

describe("the customers to tell that their cargo sailed", () => {
  const link = (more: Partial<NoticeLink>): NoticeLink => ({ shipmentId: "s", jobNumber: "CZLCL1", customer: "Alfa", status: "Booked [IMP]", linkedAt: new Date("2026-11-20T08:00:00Z"), removedAt: null, removedReason: "", removedNote: "", movedTo: "", ...more });

  it("are those of the shipments marked Loaded: not one left behind, nor one nobody has marked", () => {
    const links = [
      link({ shipmentId: "a", jobNumber: "CZLCL1", loadState: "loaded" }),
      link({ shipmentId: "b", jobNumber: "CZLCL2", loadState: "short_shipped" }),
      link({ shipmentId: "c", jobNumber: "CZLCL3", loadState: "booked" }),
      link({ shipmentId: "d", jobNumber: "CZLCL4", loadState: "in_hub" }),
      link({ shipmentId: "e", jobNumber: "CZLCL5", loadState: "loaded", status: "Cancelled Shipment" }),
    ];
    expect(sailedRows(links, [], "Cancelled Shipment").map((r) => r.jobNumber)).toEqual(["CZLCL1"]);
  });
});

describe("a link to a sailing that has left (Review R1-m5)", () => {
  it("asks whether the shipments sailed on it: Loaded or Short-shipped, never Booked for ever", () => {
    for (const stage of ["departed", "arrived", "devanned"]) expect(linkMarkRefusal(stage, undefined)).toBe("This sailing has left: say whether these shipments sailed on it.");
    expect(linkMarkRefusal("departed", "loaded")).toBeNull();
    expect(linkMarkRefusal("departed", "short_shipped")).toBeNull();
    // One still to come takes them as Booked, as before.
    expect(linkMarkRefusal("open", undefined)).toBeNull();
    expect(linkMarkRefusal("closed", undefined)).toBeNull();
  });
});

describe("what holds a sailing until a manager says why (Council Outlay 19, C1, C3)", () => {
  const user = { unmarked: 0, markLoaded: false, isManager: false };
  const manager = { ...user, isManager: true };

  it("holds closing and leaving for parties nobody screened, as for a match", () => {
    expect(stageMoveRefusal("open", "closed", { ...user, unscreened: 2 })).toEqual({ denied: "2 parties on this sailing were not screened, or their screening has run out: only a manager sets it to Closed for cargo, with the reason." });
    expect(stageMoveRefusal("closed", "departed", { ...manager, unscreened: 1 })).toEqual({ refused: "A party on this sailing was not screened, or its screening has run out: say why it goes ahead to Departed." });
    expect(stageMoveRefusal("closed", "departed", { ...manager, unscreened: 1, screeningReason: "ordered" })).toBeNull();
  });

  it("holds leaving - not closing - for what the box has no record of", () => {
    expect(goAheadHolds("open", "closed", { boxLacking: "the seal" })).toEqual([]);
    expect(stageMoveRefusal("closed", "departed", { ...user, boxLacking: "the seal" })).toEqual({ denied: "The box has no record of the seal: only a manager sets it to Departed, with the reason." });
    expect(stageMoveRefusal("departed", "arrived", { ...user, boxLacking: "the seal", unscreened: 3 })).toBeNull();
  });

  it("says every hold at once, and keeps each in the note with the one reason", () => {
    const holds = goAheadHolds("closed", "departed", { screeningHits: 1, unscreened: 2, boxLacking: "the VGM" });
    expect(holds.map((h) => h.kept)).toEqual(["screening match aboard", "2 parties not screened", "left without a record of the VGM"]);
    expect(goAheadNote(holds, "agreed with compliance")).toBe("screening match aboard, 2 parties not screened, left without a record of the VGM, confirmed: agreed with compliance");
    expect(goAheadNote([], "anything")).toBe("");
    expect(goAheadNote(holds, "")).toBe("");
  });

  it("holds nothing on a set-back", () => {
    expect(stageMoveRefusal("closed", "open", { ...user, unscreened: 5, screeningHits: 2 })).toBeNull();
  });
});
