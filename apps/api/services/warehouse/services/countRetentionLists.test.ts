import { describe, expect, it } from "vitest";
import { lineOfJob, linesOfCode, missingAfterCounts, severalLinesWords, type CountableLine } from "./stockCount";
import { erasedHandover, eventsWithoutDriver, eventsWithoutOldDrivers, handoverDue, keepEvent, keepRefusal, mayErase, monthsBefore, oldDriverLine, withKeep } from "./handoverRetention";
import { gateOutOverridesOf } from "./containerSeam";
import { mrnFromShipment } from "./copiedCargo";
import type { GateHandover } from "../schemas/gateMovement.schema";

// Test Council, fix step 4, slice S5: a stock count with two lines of one job (S5-20), what follows a
// line missing after a count (S5-Q5), how long drivers' details are kept (S5-Q3), the month's list of
// gate-out overrides (S5-14) and an MRN copied from the shipment (S5-15). Pure.

const line = (id: string, job: string, location: string, more: Partial<CountableLine> = {}): CountableLine => ({ id, movementId: `m-${id}`, job, customer: "Alpine", pieces: 2, location, status: "Available", closedAt: null, ...more });

describe("a typed job number with two stock lines on hand (S5-20)", () => {
  const lines = [line("l1", "CZ77", "A-01"), line("l2", "CZ77", "A-05"), line("l3", "CZ78", "A-02"), line("gone", "CZ77", "A-09", { status: "Picked" })];

  it("finds every line on hand of the job, never one that left", () => {
    expect(linesOfCode(lines, " cz77 ").map((l) => l.id)).toEqual(["l1", "l2"]);
    expect(linesOfCode(lines, "CZ78").map((l) => l.id)).toEqual(["l3"]);
    expect(linesOfCode(lines, "")).toEqual([]);
  });

  it("means the line recorded at the place given - no longer always the first", () => {
    const both = linesOfCode(lines, "CZ77");
    expect(lineOfJob(both, "a-05", new Set())?.id).toBe("l2");
    expect(lineOfJob(both, "A-01", new Set())?.id).toBe("l1");
  });

  it("means the only one not counted yet, and asks when it cannot tell", () => {
    const both = linesOfCode(lines, "CZ77");
    expect(lineOfJob(both, "B-01", new Set(["l1"]))?.id).toBe("l2");
    expect(lineOfJob(both, "B-01", new Set())).toBeNull();
    expect(lineOfJob(both, "B-01", new Set(["l1", "l2"]))).toBeNull();
    expect(severalLinesWords(both)).toBe("CZ77 has 2 stock lines on hand (A-01, A-05): scan the label of the one you count, or type the job number at the place the line is recorded in.");
  });
});

describe("missing after a finished count (S5-Q5 (c))", () => {
  const expected = (id: string, job: string, location: string) => ({ lineId: id, movementId: `m-${id}`, job, customer: "Alpine", pieces: 2, location });
  const scan = (id: string) => ({ code: id, lineId: id, movementId: null, job: "", recordedLocation: "A-01", foundLocation: "A-01", state: "found" as const, at: "2026-11-20T09:00:00Z", by: "Eva" });
  const count = (id: string, finishedAt: string | null, exp: string[], scanned: string[]) => ({ id, zone: "A", finishedAt: finishedAt ? new Date(finishedAt) : null, finishedBy: "Eva", expected: exp.map((x) => expected(x, `CZ-${x}`, "A-01")), lines: scanned.map(scan) });
  const onHand = [line("l1", "CZ-l1", "A-01"), line("l2", "CZ-l2", "A-02"), line("l3", "CZ-l3", "A-03")];

  it("lists what a finished count expected and never scanned, while the line is still on hand", () => {
    const rows = missingAfterCounts([count("c1", "2026-11-20T10:00:00Z", ["l1", "l2"], ["l1"])], onHand);
    expect(rows).toEqual([{ lineId: "l2", movementId: "m-l2", job: "CZ-l2", customer: "Alpine", pieces: 2, location: "A-02", countId: "c1", zone: "A", finishedAt: "2026-11-20T10:00:00.000Z", finishedBy: "Eva" }]);
  });

  it("drops a line once it left, and once a later count found it; a count still open lists nothing", () => {
    const counts = [count("c1", "2026-11-20T10:00:00Z", ["l1", "l2", "l3"], []), count("c2", "2026-11-22T10:00:00Z", ["l2"], ["l2"]), count("open", null, ["l1"], [])];
    // l2 was found two days later; l3 has left; l1 is still missing.
    expect(missingAfterCounts(counts, onHand.filter((l) => l.id !== "l3")).map((r) => r.lineId)).toEqual(["l1"]);
  });

  it("names a line missed by several counts once, by the newest", () => {
    const counts = [count("old", "2026-11-10T10:00:00Z", ["l1"], []), count("new", "2026-11-20T10:00:00Z", ["l1"], [])];
    expect(missingAfterCounts(counts, onHand).map((r) => [r.lineId, r.countId])).toEqual([["l1", "new"]]);
  });
});

describe("how long a driver's details are kept (S5-Q3 (b))", () => {
  const handover: GateHandover = { driver: "Jan Novák", plate: "1AB 2345", idLast: "1234", signature: "data:image/png;base64,AAAA", plateCheck: "matches", plateReason: "", at: "2025-11-20T10:00:00.000Z", by: "Eva" };
  const now = new Date("2026-11-28T08:00:00.000Z");

  it("is 12 months after the release, counted as Trucking counts them", () => {
    expect(monthsBefore(now, 12).toISOString()).toBe("2025-11-28T08:00:00.000Z");
    expect(handoverDue(handover, now)).toBe(true);
    expect(handoverDue({ ...handover, at: "2025-12-01T10:00:00.000Z" }, now)).toBe(false);
    expect(handoverDue(null, now)).toBe(false);
    // Erased once.
    expect(handoverDue(erasedHandover(handover, now), now)).toBe(false);
  });

  it("blanks the name, the ID characters and the signature, and keeps the plate, the day and the check", () => {
    expect(erasedHandover(handover, now)).toEqual({ ...handover, driver: "", idLast: "", signature: "", erasedAt: "2026-11-28T08:00:00.000Z" });
  });

  it("takes the driver out of the release's History line too, the plate stays", () => {
    const events = [
      { kind: "impRelease", label: "WH release", at: "2025-11-20T10:00:00.000Z", by: "Eva", detail: "taken by Jan Novák · 1AB 2345 · ID …1234" },
      { kind: "created", label: "Movement created", at: "2025-11-19T10:00:00.000Z", by: "Eva" },
    ];
    expect(eventsWithoutDriver(events, handover)).toEqual([{ ...events[0], detail: "taken by (removed) · 1AB 2345 · ID (removed)" }, events[1]]);
  });
});

// Review of Test Council system-26: a voided WH release takes its hand-over off the record, so the erasing - which
// read the driver's name from the hand-over - never reached its History line, and the name stayed for good.
describe("the History lines of older WH releases", () => {
  const before = new Date("2025-11-28T08:00:00.000Z");
  const voided = { kind: "impRelease", label: "WH release", at: "2025-01-20T10:00:00.000Z", by: "Eva", detail: "taken by Jan Novák · 5EF0000 (not the announced truck: replacement truck · haulier confirmed) · ID …1234" };
  const recent = { kind: "impRelease", label: "WH release", at: "2026-11-20T10:00:00.000Z", by: "Eva", detail: "taken by Petr Malý · 1AB2345 · ID …9876" };
  const offline = { kind: "impRelease", label: "WH release", at: "2025-02-01T10:00:00.000Z", by: "Eva", detail: "recorded offline 10:00 · taken by Jan Novák · 1AB2345 · ID …AB12" };

  it("lose the driver's name and ID characters once older than the period, read from the line itself; the plate and the reason stay", () => {
    const events = [voided, { kind: "stampVoided", label: "WH release voided", at: "2025-01-20T11:00:00.000Z", by: "Max", detail: "wrong truck" }, offline, recent];
    expect(eventsWithoutOldDrivers(events, before)).toEqual([
      { ...voided, detail: "taken by (removed) · 5EF0000 (not the announced truck: replacement truck · haulier confirmed) · ID (removed)" },
      events[1],
      { ...offline, detail: "recorded offline 10:00 · taken by (removed) · 1AB2345 · ID (removed)" },
      recent,
    ]);
  });

  it("are found while they still name the driver, and not once erased", () => {
    expect(oldDriverLine(voided, before)).toBe(true);
    expect(oldDriverLine(recent, before)).toBe(false);
    expect(oldDriverLine({ ...voided, detail: "taken by (removed) · 5EF0000 · ID (removed)" }, before)).toBe(false);
    expect(oldDriverLine({ ...voided, kind: "releaseRequested" }, before)).toBe(false);
  });
});

// Review 5, M3: the signature is the proof a claim may need.
describe("what holds the erasing of a hand-over (Review 5, M3)", () => {
  const old: GateHandover = { driver: "Jan Novák", plate: "1AB 2345", idLast: "1234", signature: "data:image/png;base64,AAAA", plateCheck: "matches", plateReason: "", at: "2025-01-20T10:00:00.000Z", by: "Eva" };
  const now = new Date("2026-11-28T08:00:00.000Z");
  const kept = withKeep(old, true, "Petr", " Consignee disputes who took it ", now);

  it("is a manager's keep-for-a-claim mark, with who, when and why - taken off the same way", () => {
    expect(keepRefusal(old, true, false, "Consignee disputes who took it")).toEqual({ denied: expect.stringMatching(/Only a manager/) });
    expect(keepRefusal(old, true, true, "no")).toEqual({ refused: expect.stringMatching(/Say which claim/) });
    expect(keepRefusal(old, true, true, "Consignee disputes who took it")).toBeNull();
    expect(kept.keptForClaim).toEqual({ by: "Petr", at: "2026-11-28T08:00:00.000Z", reason: "Consignee disputes who took it" });
    expect(keepRefusal(kept, true, true, "again and again")).toEqual({ refused: expect.stringMatching(/kept for a claim already/) });
    expect(keepRefusal(kept, false, true, "x")).toEqual({ refused: expect.stringMatching(/Say why it is no longer needed/) });
    expect(keepRefusal(old, false, true, "claim settled")).toEqual({ refused: "This hand-over is not kept for a claim" });
    expect(withKeep(kept, false, "Petr", "claim settled", now)).toEqual(old);
    expect(keepEvent(true, "Petr", "Consignee disputes", now)).toMatchObject({ kind: "handoverKept", by: "Petr", detail: "Consignee disputes" });
    expect(keepEvent(false, "Petr", "claim settled", now)).toMatchObject({ kind: "handoverKeepEnded", detail: "claim settled" });
    // Nothing to keep on a record never released to a driver, or once the details are gone.
    expect(keepRefusal(null, true, true, "Consignee disputes")).toEqual({ refused: expect.stringMatching(/no hand-over/) });
    expect(keepRefusal(erasedHandover(old, now), true, true, "Consignee disputes")).toEqual({ refused: expect.stringMatching(/removed already/) });
  });

  it("is the mark, an open claim on the shipment, and not knowing whether there is one", () => {
    expect(mayErase(old, now, "s1", false)).toBe(true);
    expect(mayErase(kept, now, "s1", false)).toBe(false);
    expect(mayErase(old, now, "s1", true)).toBe(false);
    // Shipments could not be asked: kept.
    expect(mayErase(old, now, "s1", null)).toBe(false);
    // A record of its own has no claim file to ask.
    expect(mayErase(old, now, null, null)).toBe(true);
    // Within its 12 months nothing is erased whatever else.
    expect(mayErase({ ...old, at: "2026-06-01T10:00:00.000Z" }, now, null, false)).toBe(false);
  });
});

describe("the month's gate-out overrides (S5-14)", () => {
  it("lists what was missing, the reason and who, newest first, by the Prague day", () => {
    const day = (at: Date) => at.toISOString().slice(0, 10);
    const box = (id: string, number: string, at: string, kind = "gateOutOverride") => ({ id, number, events: [{ kind, label: "Gate-out with what was missing: The VGM is not sent; WCZ1: no export MRN", at, by: "Petr", detail: "Export declaration at the port of loading" }] });
    const rows = gateOutOverridesOf([box("a", "MSCU6119027", "2026-11-05T10:00:00Z"), box("b", "TGHU1111110", "2026-11-20T10:00:00Z"), box("c", "TGHU2222220", "2026-10-30T10:00:00Z"), box("d", "TGHU3333330", "2026-11-21T10:00:00Z", "gateOut")], "2026-11", day);
    expect(rows.map((r) => r.number)).toEqual(["TGHU1111110", "MSCU6119027"]);
    expect(rows[0]).toEqual({ containerId: "b", number: "TGHU1111110", missing: "The VGM is not sent; WCZ1: no export MRN", reason: "Export declaration at the port of loading", by: "Petr", at: "2026-11-20T10:00:00Z" });
  });
});

describe("an MRN copied from the shipment (S5-15)", () => {
  it("is told from one typed at the gate by who recorded it", () => {
    expect(mrnFromShipment("Shipments")).toBe(true);
    expect(mrnFromShipment("Eva Nováková (Shipments)")).toBe(true);
    expect(mrnFromShipment("Eva Nováková")).toBe(false);
    expect(mrnFromShipment("")).toBe(false);
    expect(mrnFromShipment(null)).toBe(false);
  });
});
