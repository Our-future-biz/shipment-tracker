import { describe, expect, it } from "vitest";
import type { GateEvent } from "../schemas/gateMovement.schema";
import {
  conditionNotGood,
  countedText,
  damageNotice,
  isLooseImport,
  receiptBlocked,
  receiptDateMoveRefusal,
  receiptMissing,
  tallyFirst,
  tallyMissing,
  receiptOf,
  exportReceiptShort,
  openedByReceipt,
  importReceiptPiecesRefusal,
  receiptPiecesRefusal,
  receiptSuggestions,
  suggestionsNotice,
  ZERO_PIECES,
  notArrived,
} from "./positionReceipt";
import { keptReceivedDay, pragueDate, pragueDayStart } from "./storage";

// Pure rules of the receipt of loose import cargo (no database: runs in the plain test run; the
// service itself is tested in tests/positionReceipt.test.ts under `encore test`).

describe("what a receipt takes (mock council R28, R29)", () => {
  it("refuses 0 pieces and points to a Short exception; not counted is fine", () => {
    expect(receiptPiecesRefusal(0)).toBe(ZERO_PIECES);
    expect(ZERO_PIECES).toMatch(/Short exception/);
    expect(receiptPiecesRefusal(null)).toBeNull();
    // Test Council S3-05: the receipt of loose import cargo needs its count (the stock line took the expected colli).
    expect(importReceiptPiecesRefusal(null)).toBe("Count the colli first — a receipt is recorded with the colli counted");
    expect(importReceiptPiecesRefusal(0)).toBe(ZERO_PIECES);
    expect(importReceiptPiecesRefusal(8)).toBeNull();
    expect(receiptPiecesRefusal(1)).toBeNull();
    expect(receiptPiecesRefusal(-1)).toMatch(/whole number from 1/);
    expect(receiptPiecesRefusal(1.5)).toMatch(/whole number from 1/);
  });

  it("lets only a manager move the receipt's date, only earlier, with a reason", () => {
    expect(receiptDateMoveRefusal("2026-11-20", "2026-11-18", "manager", "came on Wednesday")).toBeNull();
    expect(receiptDateMoveRefusal("2026-11-20", "2026-11-18", "admin", "came on Wednesday")).toBeNull();
    expect(receiptDateMoveRefusal("2026-11-20", "2026-11-18", "user", "came on Wednesday")).toMatch(/a manager moves it earlier/);
    expect(receiptDateMoveRefusal("2026-11-20", "2026-11-21", "manager", "typo")).toMatch(/only earlier/);
    expect(receiptDateMoveRefusal("2026-11-20", "", "manager", "typo")).toMatch(/can't be cleared/);
    expect(receiptDateMoveRefusal("2026-11-20", "2026-11-18", "manager", " x ")).toMatch(/Give a reason/);
    expect(receiptDateMoveRefusal("2026-11-20", "2026-11-18", "manager", "x".repeat(501))).toMatch(/too long/);
  });
});

const out = { visit: "výdej", receivedAt: null, impRelease: null, status: "Expected" };
const ev = (kind: string, extra: Partial<GateEvent> & { receipt?: unknown } = {}): GateEvent => ({ kind, label: kind, at: "2026-11-20T09:00:00Z", by: "Jana", ...extra }) as GateEvent;

describe("receipt rules", () => {
  it("takes a receipt only for outbound cargo in no container, not yet received or released", () => {
    expect(receiptBlocked(out, null)).toBeNull();
    expect(receiptBlocked({ ...out, visit: "příjem" }, null)).toMatch(/Only outbound/);
    expect(receiptBlocked(out, "MSKU 611 902-7")).toMatch(/house of container MSKU 611 902-7/);
    expect(receiptBlocked({ ...out, receivedAt: new Date() }, null)).toMatch(/already received/);
    expect(receiptBlocked({ ...out, impRelease: new Date() }, null)).toMatch(/already released/);
    expect(receiptBlocked({ ...out, status: "Refused" }, null)).toMatch(/refused/);
    // Import cargo that comes in a container (FCL, a container number, the yard) is not loose cargo.
    expect(receiptBlocked({ ...out, operationType: "FCL stripping" }, null)).toMatch(/comes in a container/);
    // A container number alone (a sea LCL import carries its consol container's): named, not "FCL" (mock council S11-3).
    expect(receiptBlocked({ ...out, containerNumber: "MSKU6119027" }, null)).toBe(
      "It has container number MSKU6119027 — it is received at that container's stripping tally, or by the Received in warehouse date",
    );
    expect(receiptBlocked({ ...out, operationType: "FCL stripping", containerNumber: "MSKU6119027" }, null)).toMatch(/comes in a container \(FCL/);
  });

  it("words the count as the tally does", () => {
    expect(countedText(6, 6, "Damaged packaging", "A-03-2")).toBe("6 of 6 colli counted · Damaged packaging · at A-03-2");
    expect(countedText(null, 6, "", "")).toBe("");
  });

  it("a condition other than Good offers the Damaged exception (Q20)", () => {
    expect(conditionNotGood("Good")).toBe(false);
    expect(conditionNotGood("")).toBe(false);
    expect(conditionNotGood(" Wet ")).toBe(true);
    expect(damageNotice("Wet")).toBe("Wet — record a Damaged exception?");
  });

  it("suggests Short / Over for a count difference and Damaged for the condition", () => {
    expect(receiptSuggestions(10, 10, "Good")).toEqual([]);
    expect(receiptSuggestions(10, null, "Good")).toEqual([]);
    expect(receiptSuggestions(10, 12, "Good")).toEqual([{ type: "Over", pieces: 2 }]);
    const s = receiptSuggestions(10, 9, "Damaged cargo");
    expect(s).toEqual([
      { type: "Short", pieces: 1 },
      { type: "Damaged", pieces: null },
    ]);
    expect(suggestionsNotice(s, 10, "Damaged cargo")).toBe("Short 1 colli against the expected 10 — record an exception? · Damaged cargo — record a Damaged exception?");
  });

  it("reads the receipt that counts from the events (a void takes it back)", () => {
    const facts = { pieces: 6, condition: "Good", location: "A-1" };
    expect(receiptOf([])).toBeNull();
    expect(receiptOf([ev("positionReceived", { receipt: facts })])).toEqual(facts);
    expect(receiptOf([ev("positionReceived", { receipt: facts }), ev("positionReceiptVoided")])).toBeNull();
    expect(receiptOf([ev("positionReceived", { receipt: facts }), ev("positionReceiptVoided"), ev("positionReceived", { receipt: { ...facts, pieces: 5 } }), ev("gateIn")])).toEqual({ ...facts, pieces: 5 });
  });
});

describe("the WH release of loose import cargo waits for its receipt", () => {
  const loose = { visit: "výdej", receivedAt: null, loadInDate: "", impRelease: null, leftAt: null };
  it("holds outbound cargo in no container until a receipt or the typed date (the web's receiptMissing)", () => {
    expect(receiptMissing(loose, false)).toBe(true);
    expect(receiptMissing({ ...loose, receivedAt: new Date() }, false)).toBe(false);
    expect(receiptMissing({ ...loose, loadInDate: "2026-11-20" }, false)).toBe(false);
    // A house is received at its container's tally; inbound cargo by its WH receipt stamp.
    expect(receiptMissing(loose, true)).toBe(false);
    expect(receiptMissing({ ...loose, visit: "příjem" }, false)).toBe(false);
    expect(receiptMissing({ ...loose, impRelease: new Date() }, false)).toBe(false);
  });

  // Review of step 7: Import FCL (FCL stripping, a container number, the yard) comes in its container.
  it("holds only truly loose cargo — not import cargo that comes in a container", () => {
    const lcl = { ...loose, operationType: "LCL consolidation", containerNumber: "" };
    expect(isLooseImport(lcl, false)).toBe(true);
    expect(receiptMissing(lcl, false)).toBe(true);
    for (const over of [{ operationType: "FCL stripping" }, { operationType: "Container yard storage" }, { operationType: "FCL transload (cross-stuff)" }, { containerNumber: "MSKU6119027" }]) {
      expect(isLooseImport({ ...lcl, ...over }, false)).toBe(false);
      expect(receiptMissing({ ...lcl, ...over }, false)).toBe(false);
    }
    expect(isLooseImport({ ...lcl, containerNumber: "  " }, false)).toBe(true);
    expect(isLooseImport({ ...lcl, operationType: "Cargo storage" }, false)).toBe(true);
  });
});

// Owl Council 2, W1: every sea LCL import carries its box's container number, and that number alone
// passed the release's "received" check.
describe("an import house of a consol box that nobody received", () => {
  const house = { visit: "výdej", receivedAt: null, loadInDate: "", impRelease: null, leftAt: null, operationType: "LCL consolidation", containerNumber: "MSKU6119027" };
  it("waits at the WH release: a container number is no receipt", () => {
    expect(receiptMissing(house, false)).toBe(false);
    expect(tallyMissing(house, false)).toBe(true);
    expect(tallyMissing({ ...house, operationType: "Cargo storage" }, false)).toBe(true);
    expect(tallyFirst(" MSKU6119027 ")).toContain("container MSKU6119027:");
  });
  it("passes once it is received: a tally tick, a receipt, or the typed date", () => {
    expect(tallyMissing({ ...house, receivedAt: new Date() }, false)).toBe(false);
    expect(tallyMissing({ ...house, loadInDate: "2026-11-20" }, false)).toBe(false);
  });
  it("leaves alone a house built on its container (the tally holds it), a full container, the yard, cargo with no number, inbound and released cargo", () => {
    expect(tallyMissing(house, true)).toBe(false);
    for (const over of [{ operationType: "FCL stripping" }, { operationType: "Container yard storage" }, { operationType: "FCL transload (cross-stuff)" }, { containerNumber: "" }, { containerNumber: "  " }, { visit: "příjem" }, { impRelease: new Date() }, { leftAt: new Date() }]) {
      expect(tallyMissing({ ...house, ...over }, false), JSON.stringify(over)).toBe(false);
    }
  });
});

describe("a receipt or tally tick keeps an earlier typed received day", () => {
  it("keeps a typed day earlier than the receipt's day, nothing else", () => {
    expect(keptReceivedDay("2026-11-18", "2026-11-20")).toBe("2026-11-18");
    expect(keptReceivedDay("2026-11-20", "2026-11-20")).toBeNull();
    expect(keptReceivedDay("2026-11-22", "2026-11-20")).toBeNull();
    expect(keptReceivedDay("", "2026-11-20")).toBeNull();
    expect(keptReceivedDay("18.11.2026", "2026-11-20")).toBeNull();
  });

  it("receives at the start of that Prague day (winter and summer time)", () => {
    expect(pragueDayStart("2026-11-18").toISOString()).toBe("2026-11-17T23:00:00.000Z");
    expect(pragueDayStart("2026-07-01").toISOString()).toBe("2026-06-30T22:00:00.000Z");
    // The days the clocks change: still midnight there.
    for (const d of ["2026-03-29", "2026-10-25"]) {
      expect(pragueDate(pragueDayStart(d))).toBe(d);
      expect(pragueDate(new Date(pragueDayStart(d).getTime() - 1))).not.toBe(d);
    }
  });
});

// Test Council S3-Q1, answer (b): a short export receipt opens its Short exception by itself, as the tally does.
describe("an export receipt that came short", () => {
  it("is short by what was not counted of the expected colli", () => {
    expect(exportReceiptShort(10, 8)).toBe(2);
    expect(exportReceiptShort(10, 10)).toBe(0);
    // More than expected is an Over, still offered; no count and unknown expected colli open nothing.
    expect(exportReceiptShort(10, 12)).toBe(0);
    expect(exportReceiptShort(10, null)).toBe(0);
    expect(exportReceiptShort(10, undefined)).toBe(0);
    expect(exportReceiptShort(0, 5)).toBe(0);
  });

  it("is taken back by a void of that receipt: its own Short only", () => {
    const stampedAt = new Date("2026-11-27T08:15:00.000Z");
    const own = { type: "Short", note: "Short at the WH receipt: 8 of 10 colli counted", createdAt: new Date(stampedAt) };
    expect(openedByReceipt(own, stampedAt)).toBe(true);
    expect(openedByReceipt({ ...own, type: "Damaged" }, stampedAt)).toBe(false);
    expect(openedByReceipt({ ...own, note: "Two pallets missing" }, stampedAt)).toBe(false);
    // The Short of an earlier receipt, voided and stamped again since.
    expect(openedByReceipt({ ...own, createdAt: new Date("2026-11-26T08:15:00.000Z") }, stampedAt)).toBe(false);
  });

  it("tells the Short as opened, and still asks about damage", () => {
    const s = receiptSuggestions(10, 8, "Damaged packaging");
    expect(suggestionsNotice(s, 10, "Damaged packaging", true)).toBe(
      "Short 2 colli against the expected 10 — a Short exception is open: the cargo is on hold until it is resolved · Damaged packaging — record a Damaged exception?",
    );
    // An Over is offered as before, opened or not.
    expect(suggestionsNotice(receiptSuggestions(10, 12, "Good"), 10, "Good", true)).toBe("Over 2 colli against the expected 10 — record an exception?");
  });
});

describe("notArrived (cargo whose release cannot be asked for yet; the web's steps.ts is the same rule)", () => {
  const at = new Date("2026-12-17T08:00:00Z");
  const out = { visit: "výdej", receivedAt: null, loadInDate: "", impRelease: null, leftAt: null, containerNumber: "", operationType: "LCL consolidation", gateIn: null, expDraft: null, expReceipt: null };
  it("holds loose import cargo until it is received, or its pick-up run came in", () => {
    expect(notArrived(out, null)).toBe(true);
    expect(notArrived({ ...out, loadInDate: "2026-12-16" }, null)).toBe(false);
    expect(notArrived({ ...out, receivedAt: at }, null)).toBe(false);
    expect(notArrived({ ...out, gateIn: at }, null)).toBe(false);
  });
  it("holds a house until its container is at the gate, never an old one-position container or FCL cargo", () => {
    expect(notArrived(out, { tallyRequired: true, gateInAt: null })).toBe(true);
    expect(notArrived(out, { tallyRequired: true, gateInAt: at })).toBe(false);
    expect(notArrived(out, { tallyRequired: false, gateInAt: null })).toBe(false);
    expect(notArrived({ ...out, containerNumber: "MSKU6119027" }, null)).toBe(true);
    expect(notArrived({ ...out, operationType: "FCL stripping", containerNumber: "MSKU6119027" }, null)).toBe(false);
  });
  it("holds inbound cargo until a gate-in or a (draft) receipt", () => {
    const inbound = { ...out, visit: "příjem" };
    expect(notArrived(inbound, null)).toBe(true);
    for (const k of ["gateIn", "expDraft", "expReceipt", "receivedAt"]) expect(notArrived({ ...inbound, [k]: at }, null)).toBe(false);
  });
});
