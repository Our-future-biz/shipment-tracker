import { describe, expect, it } from "vitest";
import type { interfaces } from "@/lib/api/client";
import { checklistCount, checklistTexts, logEditing, notLoggedWords, notToldOf, noteChangedMeanwhile, noteEditorOnRead, noteRequest, noteUnsaved, recordedWords, sailedToldWords, seenOf, toldAgainWords, toTell } from "./sailingLog";

describe("the customers still to tell (Council Outlay 14, C6)", () => {
  it("are the rows nobody has told yet", () => {
    const told = { at: "2026-11-24T09:00:00Z", byName: "Eva", channel: "email" };
    const rows = [
      { shipmentId: "a", told: null },
      { shipmentId: "b", told },
      { shipmentId: "c", told: null },
    ];
    expect(toTell(rows).map((r) => r.shipmentId)).toEqual(["a", "c"]);
    expect(toTell([{ shipmentId: "b", told }])).toEqual([]);
    expect(toTell([])).toEqual([]);
  });

  it("are counted as the board counts them: the rolled ones, and the sailed ones once the sailing has left (COL-2295)", () => {
    const told = { at: "2026-11-24T09:00:00Z", byName: "Eva", channel: "email" };
    const rows = (...t: (typeof told | null)[]) => t.map((x, i) => ({ shipmentId: String(i), told: x })) as unknown as interfaces.SailingNoticeRow[];
    expect(notToldOf({ hasSailed: true, sailed: rows(null, told, null), rolled: rows(null) })).toBe(3);
    expect(notToldOf({ hasSailed: false, sailed: rows(null), rolled: rows(told) })).toBe(0);
  });

  it("told already are named with who told them and when before they are recorded again, and what the list showed goes with it (system-31 no. 192)", () => {
    const rows = [
      { shipmentId: "a", jobNumber: "CZLCL1", customer: "", told: { at: "2026-11-24T09:00:00Z", byName: "Eva", channel: "email" } },
      { shipmentId: "b", jobNumber: "CZLCL2", customer: "", movedAt: "2026-11-22T08:00:00Z", told: null },
      { shipmentId: "c", jobNumber: "", customer: "", told: { at: "2026-11-25T09:00:00Z", byName: "", channel: "email" } },
    ];
    expect(toldAgainWords(rows, ["b"])).toBeNull();
    expect(toldAgainWords(rows, ["a", "b"])).toBe("Told already: CZLCL1 (Eva, 24.11.2026 10:00). Click Record again if you told that customer once more.");
    expect(toldAgainWords(rows, ["a", "c"])).toContain("a shipment with no number yet (somebody, 25.11.2026 10:00). Click Record again if you told those customers once more.");
    expect(seenOf(rows, ["a", "b"])).toEqual([
      { shipmentId: "a", toldAt: "2026-11-24T09:00:00Z", movedAt: undefined },
      { shipmentId: "b", toldAt: undefined, movedAt: "2026-11-22T08:00:00Z" },
    ]);
  });
});

describe("the checklist", () => {
  it("counts the company's steps only: a ticked one no longer on the list still shows, but is not counted", () => {
    const at = "2026-11-24T09:00:00Z";
    expect(checklistCount([{ doneAt: at }, { doneAt: null }, { doneAt: at, offList: true }])).toBe("1 of 2");
    expect(checklistCount([])).toBe("0 of 0");
  });

  it("is read-only on a closed service, and before the service is read - which is never said to be closed", () => {
    expect(logEditing({ closedAt: null }, false)).toEqual({ readOnly: false, hint: "" });
    expect(logEditing({ closedAt: "2026-11-24T09:00:00Z" }, false)).toEqual({ readOnly: true, hint: "The service is closed: nothing changes until a manager reopens it." });
    expect(logEditing(null, true)).toEqual({ readOnly: true, hint: "Reading the sailing's service…" });
    expect(logEditing(null, false)).toEqual({ readOnly: true, hint: "The sailing's service could not be read, so nothing can be changed here yet." });
  });
});

describe("taking a shipment off a sailing that has left", () => {
  const told = { at: "2026-11-24T09:00:00Z", byName: "Eva", channel: "email" };
  const row = (shipmentId: string, jobNumber: string, t: typeof told | null) => ({ shipmentId, jobNumber, customer: "Alfa", told: t });
  const sailed = [row("a", "CZLCL1", told), row("b", "CZLCL2", null), row("c", "CZLCL3", told)];

  it("names the ones whose customer was told that it sailed, and says nothing when none was or nothing is read", () => {
    expect(sailedToldWords({ sailed }, ["a", "b"])).toBe("CZLCL1: the customer was already told that it sailed on this sailing. Tell them if it did not.");
    expect(sailedToldWords({ sailed }, ["a", "c"])).toBe("CZLCL1, CZLCL3: the customers were already told that they sailed on this sailing. Tell them if they did not.");
    expect(sailedToldWords({ sailed }, ["b"])).toBeNull();
    expect(sailedToldWords(null, ["a"])).toBeNull();
  });
});

describe("a hand-over note not saved yet", () => {
  it("is asked about once something else than the stored note is typed", () => {
    expect(noteUnsaved({ text: "", startedFrom: "" }, "Booked")).toBe(false);
    expect(noteUnsaved({ text: "Booked", startedFrom: "Booked" }, "Booked")).toBe(false);
    expect(noteUnsaved({ text: "Booked \n", startedFrom: "Booked" }, "Booked")).toBe(false);
    expect(noteUnsaved({ text: "Booked, seal", startedFrom: "Booked" }, "Booked")).toBe(true);
    // Emptied, and not saved.
    expect(noteUnsaved({ text: "", startedFrom: "Booked" }, "Booked")).toBe(true);
  });
});

describe("a recording that did not reach the Communication log (COL-2785)", () => {
  it("names the shipments, and says nothing when all did", () => {
    expect(notLoggedWords(["CZLCL1", "CZLCL2"])).toBe("CZLCL1, CZLCL2: recorded as told, but not written to the customer's Communication log. Write it there yourself.");
    expect(notLoggedWords([])).toBeNull();
    expect(notLoggedWords(undefined)).toBeNull();
  });
});

describe("what a recording says (Co-Loading fault 38)", () => {
  it("counts only the customers it recorded, and says which it left as they were", () => {
    expect(recordedWords(1, 1)).toEqual({ done: "Recorded: 1 customer told", already: null });
    expect(recordedWords(3, 3)).toEqual({ done: "Recorded: 3 customers told", already: null });
    expect(recordedWords(2, 1)).toEqual({ done: "Recorded: 1 customer told", already: "1 customer was told already: nothing new was recorded for that shipment." });
    expect(recordedWords(2, 0)).toEqual({ done: null, already: "2 customers were told already: nothing new was recorded for those shipments." });
  });
});

describe("the checklists in Co-Loading settings (Council Outlay 14, C5)", () => {
  const stored = { checklistImport: ["Booking confirmed", "Seal checked"], checklistExport: ["VGM sent"] };

  it("shows each stored list one step per line, and nothing before they are read", () => {
    expect(checklistTexts(stored)).toEqual({ import: "Booking confirmed\nSeal checked", export: "VGM sent" });
    expect(checklistTexts(null)).toEqual({ import: "", export: "" });
  });
});

describe("the hand-over note's box (Council Outlay 14, C5)", () => {
  it("sends the note with the stored one it started from, so a colleague's change meanwhile is refused, not written over", () => {
    expect(noteRequest({ text: "  Seal 4471 checked \n", startedFrom: "Booked" })).toEqual({ note: "Seal 4471 checked", expected: "Booked" });
    // Cleared: an empty note, still with what it started from.
    expect(noteRequest({ text: "   ", startedFrom: "Booked" })).toEqual({ note: "", expected: "Booked" });
    expect(noteRequest({ text: "First note", startedFrom: "" })).toEqual({ note: "First note", expected: "" });
  });

  it("follows the stored note while nothing else is typed, and after one's own save", () => {
    expect(noteEditorOnRead({ text: "", startedFrom: "" }, "Booked")).toEqual({ text: "Booked", startedFrom: "Booked" });
    expect(noteEditorOnRead({ text: "Booked", startedFrom: "Booked" }, "Booked, seal checked")).toEqual({ text: "Booked, seal checked", startedFrom: "Booked, seal checked" });
    // One's own save comes back trimmed: the box takes it and starts from it.
    expect(noteEditorOnRead({ text: "Mine \n", startedFrom: "Booked" }, "Mine")).toEqual({ text: "Mine", startedFrom: "Mine" });
  });

  it("keeps what is typed when a colleague's note is read meanwhile, and shows theirs beside it", () => {
    const typing = { text: "Mine, not saved yet", startedFrom: "Booked" };
    const after = noteEditorOnRead(typing, "Theirs");
    expect(after).toBe(typing);
    expect(noteChangedMeanwhile(after, "Theirs")).toBe(true);
    // A second save still names the note it started from: refused again until theirs is taken or kept over.
    expect(noteRequest(after).expected).toBe("Booked");
    // "Keep mine": it now starts from theirs, so the next save writes over it on purpose.
    expect(noteChangedMeanwhile({ ...after, startedFrom: "Theirs" }, "Theirs")).toBe(false);
    expect(noteRequest({ ...after, startedFrom: "Theirs" })).toEqual({ note: "Mine, not saved yet", expected: "Theirs" });
    // Nothing to show while the box agrees with the stored note, or nothing changed.
    expect(noteChangedMeanwhile({ text: "Theirs", startedFrom: "Booked" }, "Theirs")).toBe(false);
    expect(noteChangedMeanwhile({ text: "Mine", startedFrom: "Booked" }, "Booked")).toBe(false);
  });
});
