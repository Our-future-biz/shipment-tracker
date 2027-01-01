import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import type { ChecklistDue } from "../interfaces/interfaces";
import { cancelledNotice, cancelRefusal } from "../lib/coLoadingCancel";
import { changeText } from "../lib/coLoadingChange";
import { cleanDue, dueAsText, dueDatesOf, dueDay, dueFor, dueWords, overdueSteps, withDue } from "../lib/coLoadingChecklistDue";
import { noticeSubject, rolledRows, type NoticeLink } from "../lib/coLoadingNotices";
import { restOf, restProblem, restsOpenIn, restWords } from "../lib/coLoadingRest";

// Council Outlay 19, step 10: the rest of a shipment loaded in part (W4), due days on the checklist (K13), a cancelled sailing (K14).

describe("the rest of a shipment loaded in part (W4)", () => {
  const part = { loadState: "loaded", loadedColli: 6 };
  it("is open until somebody says where it went, and open again when that sailing is gone", () => {
    expect(restOf(part, 10)).toEqual({ colli: 4, decision: null, note: "", byName: "", at: null });
    const said = { ...part, restDecision: "sailing", restSailingId: "s2", restNote: "by truck", restByName: "Jana", restAt: new Date("2027-01-04T08:00:00Z") };
    expect(restOf({ ...said, restSailing: "WEEK 52" }, 10)).toEqual({ colli: 4, decision: "sailing", sailing: { id: "s2", name: "WEEK 52" }, note: "by truck", byName: "Jana", at: "2027-01-04T08:00:00.000Z" });
    expect(restOf({ ...said, restSailing: null }, 10)).toEqual({ colli: 4, decision: null, sailingGone: true, note: "", byName: "", at: null });
  });

  it("is none of a shipment loaded whole, not loaded, or with no more colli than were loaded", () => {
    for (const [link, colli] of [[{ loadState: "loaded" }, 10], [{ ...part, loadState: "short_shipped" }, 10], [part, 6], [part, 5]] as const) expect(restOf(link, colli)).toBeNull();
  });

  it("counts the open colli of the box, a cancelled shipment's not", () => {
    const open = restOf(part, 10)!;
    expect(restsOpenIn([{ counted: true, rest: open }, { counted: true, rest: { ...open, colli: 2 } }, { counted: false, rest: open }, { counted: true, rest: { ...open, decision: "not_coming" } }, { counted: true }])).toBe(6);
  });

  it("asks what is missing, and says it in the history", () => {
    expect(restProblem("sailing", undefined, "")).toBe("Pick the sailing the rest goes on.");
    expect(restProblem("other_way", undefined, "")).toMatch(/how the rest was sent/);
    expect(restProblem("lost", undefined, "")).toMatch(/Say where/);
    expect(restProblem("not_coming", undefined, "x".repeat(301))).toMatch(/300/);
    for (const ok of [["", ""], ["not_coming", ""], ["other_way", "by air"]] as const) expect(restProblem(ok[0], undefined, ok[1])).toBeNull();
    expect(restWords("CZ1", 4, "sailing", "WEEK 52", "")).toBe("4 colli of CZ1 left here go on WEEK 52");
    expect(restWords("CZ1", 4, "other_way", "", "by air")).toBe("4 colli of CZ1 left here sent another way: by air");
    expect(restWords("CZ1", 4, "", "", "")).toBe("4 colli of CZ1 left here: open again");
  });
});

describe("the checklist's due days (K13)", () => {
  const due = (step: string, days: number, side: string, from: string): ChecklistDue => ({ step, days, side, from });
  const DUE = [due("VGM sent", 2, "before", "cutoff"), due("Pre-alert", 1, "after", "departure"), due("Customs", 3, "before", "eta")];
  const DATES = { cutoffDate: "2027-01-10", departureDate: "2027-01-15", eta: null };
  const item = (step: string, more = {}) => ({ step, doneAt: null as string | null, ...more });

  it("says each day by its words, and not before the sailing's own day is known", () => {
    expect(DUE.map((d) => dueDay(d.step, DUE, DATES))).toEqual(["2027-01-08", "2027-01-16", null]);
    expect(dueDay("Seal", DUE, DATES)).toBeNull();
    expect([...DUE, due("x", 1, "before", "cutoff"), due("x", 0, "before", "eta")].map(dueWords)).toEqual(["2 days before cut-off", "1 day after departure", "3 days before ETA", "1 day before cut-off", "on the day of the ETA"]);
  });

  it("marks a step the day after it was due: not one ticked, off the list, or of an emptied box", () => {
    const items = [item("VGM sent"), item("Pre-alert"), item("Customs"), item("Seal")];
    expect(overdueSteps(items, DUE, DATES, "open", "2027-01-08")).toEqual([]);
    expect(overdueSteps(items, DUE, DATES, "open", "2027-01-09")).toEqual(["VGM sent"]);
    expect(overdueSteps(items, DUE, DATES, "departed", "2027-01-17")).toEqual(["VGM sent", "Pre-alert"]);
    expect(overdueSteps(items, DUE, DATES, "devanned", "2027-01-17")).toEqual([]);
    expect(overdueSteps([item("VGM sent", { doneAt: "2027-01-09T08:00:00Z" }), item("Pre-alert", { offList: true })], DUE, DATES, "open", "2027-01-17")).toEqual([]);
    expect(withDue(items, DUE, DATES, "open", "2027-01-09").map((i) => [i.step, i.due?.day, i.overdue])).toEqual([["VGM sent", "2027-01-08", true], ["Pre-alert", "2027-01-16", undefined], ["Customs", null, undefined], ["Seal", undefined, undefined]]);
  });

  it("counts an arrival from the ATA, else the carrier's ETA, else the one worked out", () => {
    const s = { cutoffDate: null, departureDate: null, etaPort: "2027-02-01" };
    expect(dueDatesOf(s).eta).toBe("2027-02-01");
    expect(dueDatesOf({ ...s, masterJobArrival: { estimatedArrival: "2027-02-03", actualArrival: null } }).eta).toBe("2027-02-03");
    expect(dueDatesOf({ ...s, masterJobArrival: { estimatedArrival: "2027-02-03", actualArrival: "2027-02-04" } }).eta).toBe("2027-02-04");
  });

  it("keeps them by the list's own words, and refuses what is no due day", () => {
    expect(cleanDue(["VGM sent", "Seal"], [due(" vgm SENT ", 0, "after", "cutoff")])).toEqual({ due: [due("VGM sent", 0, "before", "cutoff")] });
    for (const bad of [due("Other", 1, "before", "cutoff"), due("Seal", 61, "before", "cutoff"), due("Seal", 1.5, "before", "cutoff"), due("Seal", -1, "before", "cutoff"), due("Seal", 1, "near", "cutoff"), due("Seal", 1, "before", "moon")]) expect(cleanDue(["Seal"], [bad]), JSON.stringify(bad)).toHaveProperty("error");
    expect(cleanDue(["Seal"], [due("Seal", 1, "before", "eta"), due("seal", 2, "before", "eta")])).toHaveProperty("error");
  });

  it("leaves out those of a step taken off the list, and says a change in words", () => {
    expect(dueFor({ checklistImportDue: DUE }, "import", ["Customs"])).toEqual([DUE[2]]);
    expect(dueFor({ checklistImportDue: DUE }, "export", ["Customs"])).toEqual([]);
    expect(changeText({ kind: "checklist_export_due", oldValue: dueAsText(DUE.slice(0, 2)), newValue: dueAsText([due("VGM sent", 3, "before", "cutoff")]) } as never)).toBe("Due days for export sailings: VGM sent 3 days before cut-off; Pre-alert with no due day");
  });
});

describe("cancelling a sailing (K14)", () => {
  const sailing = { stage: "open", waitingBookings: 0 };
  it("is for managers, before it has left, with a reason and no booking of the agent unanswered", () => {
    expect(cancelRefusal(sailing, " Blank sailing ", true)).toBeNull();
    expect(cancelRefusal({ ...sailing, stage: "closed" }, "x", true)).toBeNull();
    expect(cancelRefusal(sailing, "x", false)).toHaveProperty("denied");
    for (const stage of ["departed", "arrived", "devanned"]) expect(cancelRefusal({ ...sailing, stage }, "x", true), stage).toHaveProperty("refused");
    expect(cancelRefusal(sailing, "  ", true)).toEqual({ refused: "Say why the sailing is cancelled." });
    expect(cancelRefusal(sailing, "x".repeat(281), true)).toHaveProperty("refused");
    expect(cancelRefusal({ ...sailing, waitingBookings: 2 }, "x", true)).toHaveProperty("refused");
  });

  it("tells the people of a shipment that waits, in its chat", () => {
    expect(cancelledNotice({ jobNumber: "CZ1" }, "WEEK 51", "Blank sailing", [{ id: "u", displayName: "Eva", email: "" } as never])).toBe("Co-Loading sailing WEEK 51 was cancelled: Blank sailing\nCZ1 is on the waiting list: put it on another sailing. The customer is still to be told.\n@Eva");
  });

  const at = (iso: string) => new Date(iso);
  const link = (shipmentId: string, more: Partial<NoticeLink> = {}): NoticeLink => ({ shipmentId, jobNumber: `CZ${shipmentId}`, customer: "Alfa", status: "Booked [IMP]", linkedAt: at("2027-01-01T08:00:00Z"), removedAt: at("2027-01-04T08:00:00Z"), removedReason: "cancelled", removedNote: "Blank sailing", movedTo: "", ...more });
  const told = (shipmentId: string, iso: string) => ({ shipmentId, toldAt: at(iso), toldByName: "Jana", channel: "email" });

  it("leaves its customers to tell: those that wait, and those moved; one told since is told once", () => {
    const rows = rolledRows([link("1"), link("2", { movedTo: "WEEK 53" }), link("3", { removedReason: "moved", movedTo: "WEEK 52", removedNote: "Sailing cancelled: Blank sailing" }), link("4", { removedReason: "removed" }), link("5", { status: "Cancelled Shipment" })], [told("1", "2027-01-03T08:00:00Z"), told("2", "2027-01-04T09:00:00Z")], "Cancelled Shipment");
    expect(rows.map((r) => [r.jobNumber, r.movedTo, r.sailingCancelled, r.told !== null])).toEqual([["CZ1", "", true, false], ["CZ2", "WEEK 53", true, true], ["CZ3", "WEEK 52", undefined, false]]);
    expect(noticeSubject("rolled", "WEEK 51", rows[0]!)).toBe("WEEK 51 cancelled, waiting for another sailing: Blank sailing");
    expect(noticeSubject("rolled", "WEEK 51", rows[1]!)).toBe("WEEK 51 cancelled, now on WEEK 53: Blank sailing");
  });
});
