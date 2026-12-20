import { describe, expect, it } from "vitest";
import { APPROVAL_QUEUES, answerOf, approvalCounts, approvalRow, noteAuthorOf, noteFor, sortedRows, type WaitingItem } from "../lib/managersApprovals";
import { answerLines } from "../lib/truckingBell";

const item = (over: Partial<WaitingItem> = {}): WaitingItem => ({ id: "x", ref: "X", who: "", text: "", by: "", since: "2026-12-01T08:00:00.000Z", level: null, note: null, amount: null, href: "/x", ...over });
const m1 = { userId: "m1", role: "manager" };
const m2 = { userId: "m2", role: "manager" };
const notBy = (id: string) => (p: { userId: string }) => (p.userId === id ? "four eyes" : null);
const act = { kind: "margin" as const, id: "c1", key: "" };

describe("who may answer what waits (Council Outlay 16, D14, D17)", () => {
  it("is asked of the action's own refusal: yours with its button, another's without", () => {
    expect(approvalRow(item({ refusalFor: notBy("m1"), act }), m2, [m1, m2])).toMatchObject({ state: "yours", why: "", act, nobodyHere: false });
    expect(approvalRow(item({ refusalFor: notBy("m1"), act }), m1, [m1, m2])).toMatchObject({ state: "another", why: "four eyes", act: null, nobodyHere: false, level: null });
    expect(approvalRow(item(), m1, [m1])).toMatchObject({ state: "yours" });
  });

  it("says nobody here can, as urgent, when every manager at work is barred; not when they were not read", () => {
    expect(approvalRow(item({ refusalFor: notBy("m1") }), m1, [m1])).toMatchObject({ state: "another", nobodyHere: true, level: "urgent" });
    expect(approvalRow(item({ refusalFor: notBy("m1") }), m1, null)).toMatchObject({ nobodyHere: false, level: null });
  });

  it("offers nothing while papers are missing, or once it is decided", () => {
    expect(approvalRow(item({ first: "the licence", act }), m2, [m2])).toMatchObject({ state: "waitsFirst", why: "the licence", act: null });
    expect(approvalRow(item({ decided: true }), m2, [m2])).toMatchObject({ state: "decided" });
  });

  it("puts the urgent first, then the oldest, and what nobody can answer yet last; counts only what waits", () => {
    const rows = [
      approvalRow(item({ id: "decided", decided: true }), m1, null),
      approvalRow(item({ id: "papers", first: "papers", level: "urgent" }), m1, null),
      approvalRow(item({ id: "new", since: "2026-12-05T08:00:00.000Z" }), m1, null),
      approvalRow(item({ id: "old" }), m1, null),
      approvalRow(item({ id: "theirs", level: "attention", refusalFor: notBy("m1") }), m1, null),
      approvalRow(item({ id: "urgent", level: "urgent" }), m1, null),
    ];
    expect(sortedRows(rows).map((r) => r.id)).toEqual(["urgent", "theirs", "old", "new", "papers", "decided"]);
    const queues = Object.fromEntries(APPROVAL_QUEUES.map((q) => [q, null])) as Parameters<typeof approvalCounts>[0];
    expect(approvalCounts({ ...queues, margin: rows })).toEqual({ waiting: 4, yours: 3, nobody: 0 });
  });
});

describe("the note and the answer (D15)", () => {
  it("leaves out a note written before the last answer, and an empty one", () => {
    const note = { text: "Key customer", byName: "Jana", at: "2026-12-02T08:00:00.000Z" };
    expect(noteFor(note, null)).toBe(note);
    expect(noteFor(note, "2026-12-01T08:00:00.000Z")).toBe(note);
    expect(noteFor(note, "2026-12-03T08:00:00.000Z")).toBeNull();
    expect(noteFor({ ...note, text: "" }, null)).toBeNull();
  });

  it("tells the note's author of the answer only while the note stands: not one taken back, nor one the last answer was for", () => {
    const note = { text: "Key customer", byUserId: "u1", at: new Date("2026-12-02T08:00:00.000Z") };
    expect(noteAuthorOf(note, null)).toBe("u1");
    expect(noteAuthorOf(note, "2026-12-01T08:00:00.000Z")).toBe("u1");
    expect(noteAuthorOf(note, "2026-12-03T08:00:00.000Z")).toBeNull();
    expect(noteAuthorOf({ ...note, text: "" }, null)).toBeNull();
    expect(noteAuthorOf(null, null)).toBeNull();
  });

  it("is for whoever booked it, once, never for who answered", () => {
    expect(answerOf("T", "/h", ["u1", "u1", null, "m1", "u2"], "m1")).toEqual({ title: "T", href: "/h", to: ["u1", "u2"] });
    // With the job's Handled By, who are told too; when they could not be read the answer says so.
    expect(answerOf("T", "/h", ["u1"], "m1", ["u3", "m1"])).toEqual({ title: "T", href: "/h", to: ["u1", "u3"] });
    expect(answerOf("T", "/h", ["u1"], "m1", null)).toEqual({ title: "T", href: "/h", to: ["u1"], handlersUnread: true });
  });

  it("is a bell line until read", () => {
    const e = { id: "e1", at: new Date("2026-12-02T08:00:00Z"), byName: "Eva", payload: { reason: "Fine", answer: { title: "Margin approved · TCZ1", href: "/trucking/consignments/c1", to: ["u1"] } } };
    expect(answerLines([e], new Set())).toEqual([expect.objectContaining({ id: "e1:ANSWERED", tripRef: "Margin approved · TCZ1", haulierName: "Eva", text: "Fine", href: "/trucking/consignments/c1", read: false })]);
    expect(answerLines([e], new Set(["e1:ANSWERED"]))[0]!.read).toBe(true);
  });
});
