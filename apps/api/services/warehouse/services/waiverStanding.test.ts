import { describe, expect, it } from "vitest";
import {
  backToPendingLabel,
  isSettlementNote,
  isWaiverNote,
  sellingLineReference,
  settlementLabel,
  settlementNote,
  settlementOf,
  waiverEvent,
  waiversOf,
  waiverTakeBackDenied,
  storageLineShortRefusal,
  otherRecordLineRefusal,
  typedReferenceRefusal,
  waivedStanding,
  waiverTakenBackDetail,
} from "./lineSettlement";
import { pragueDate } from "./storage";
import { isStorageGrewNote, reopenedGates, settledDays, storageGrewLabel, storageGrewNote, storageLineToReopen, storageReopening, type StorageLineRecord } from "./storageSettled";

// Test Council, slice S4 - the money lines of the release gates. Pure rules only (no database):
// beside the rules the plain test run includes it (the database cases are in tests/lineSettlement.test.ts).

const at = (iso: string) => new Date(iso).toISOString();
const waiver = (gate: string, amountCzk: number, when: string, by = "Jana") => waiverEvent(gate, { how: "waived", reason: `why ${amountCzk}`, amountCzk }, at(when), by);
const tick = (label: string, when: string, by = "Jana") => ({ kind: "releaseGate", label, at: at(when), by });
const record = (events: ReturnType<typeof tick>[]) => [{ id: "a", positionRef: "WCZ2026000045", gateRef: "G1", jobNumber: "CZ00000045", customer: "ACME", events }];

// S4-04: the month's list counted a waiver that was taken back, and a corrected one twice.
describe("the month's waiver list: only the waiver still standing counts", () => {
  it("a corrected waiver counts once, at what it was corrected to; the first is shown as taken back", () => {
    const list = waiversOf(
      record([
        tick("Storage settled: OK — waived CZK 1,240", "2026-11-10T09:00:00Z"),
        waiver("Storage settled", 1240, "2026-11-10T09:00:00Z"),
        tick(backToPendingLabel("Storage settled"), "2026-11-10T09:05:00Z", "Max"),
        tick("Storage settled: OK — waived CZK 124", "2026-11-10T09:06:00Z"),
        waiver("Storage settled", 124, "2026-11-10T09:06:00Z"),
      ]),
      "2026-11",
      pragueDate,
    );
    expect(list.rows.map((r) => [r.amountCzk, r.takenBack, r.takenBackBy])).toEqual([
      [124, false, ""],
      [1240, true, "Max"],
    ]);
    expect(list.rows[1]!.takenBackAt).toBe(at("2026-11-10T09:05:00Z"));
    expect(list.totalCzk).toBe(124);
    expect(list.standing).toBe(1);
  });

  it("a waiver withdrawn - the customer pays after all - is listed as taken back and not in the total", () => {
    const list = waiversOf(
      record([
        waiver("Storage settled", 1240, "2026-11-10T09:00:00Z"),
        tick(backToPendingLabel("Storage settled"), "2026-11-12T08:00:00Z"),
        tick("Storage settled: OK — invoiced: FV2026001", "2026-11-12T08:01:00Z"),
      ]),
      "2026-11",
      pragueDate,
    );
    expect(list.rows).toHaveLength(1);
    expect(list.rows[0]).toMatchObject({ amountCzk: 1240, takenBack: true });
    expect(list).toMatchObject({ totalCzk: 0, standing: 0 });
  });

  it("another line set back to Pending takes nothing back, and each line of a record stands on its own", () => {
    const list = waiversOf(
      record([
        waiver("Storage settled", 500, "2026-11-10T09:00:00Z"),
        waiver("Charges", 300, "2026-11-10T09:01:00Z"),
        tick(backToPendingLabel("Charges"), "2026-11-11T09:00:00Z"),
        tick("B/L / release order: back to Pending", "2026-11-11T09:01:00Z"),
      ]),
      "2026-11",
      pragueDate,
    );
    expect(list.rows.map((r) => [r.gate, r.takenBack])).toEqual([
      ["Charges", true],
      ["Storage settled", false],
    ]);
    expect(list.totalCzk).toBe(500);
  });

  // Review of fix step 4, B-M2: waived CZK 1,200 at 10 days; the clock set the line back at 15; she waived again.
  it("waived, grew, waived again, taken back: every waiver standing on the line goes with the take-back", () => {
    const grew = { kind: "storageSettledGrew", label: storageGrewLabel(10, 15), at: at("2026-11-15T03:00:00Z"), by: "Warehouse" };
    const first = [waiver("Storage settled", 1200, "2026-11-10T09:00:00Z"), grew];
    // The dialog starts from the estimate less what stands: CZK 1,800 for 15 days less 1,200 = 600 on top.
    expect(waivedStanding(first, "Storage settled")).toBe(1200);
    const topped = [...first, waiver("Storage settled", 600, "2026-11-15T09:00:00Z")];
    expect(waiversOf(record(topped), "2026-11", pragueDate)).toMatchObject({ totalCzk: 1800, standing: 2 });
    expect(waivedStanding(topped, "Storage settled")).toBe(1800);
    // The slip the review showed - the whole 1,800 again - is corrected by one take-back: both go.
    const slipped = [...first, waiver("Storage settled", 1800, "2026-11-15T09:00:00Z")];
    expect(waiversOf(record(slipped), "2026-11", pragueDate)).toMatchObject({ totalCzk: 3000, standing: 2 });
    const back = [...slipped, tick(backToPendingLabel("Storage settled"), "2026-11-15T09:10:00Z", "Max")];
    const list = waiversOf(record(back), "2026-11", pragueDate);
    expect(list.rows.map((r) => [r.amountCzk, r.takenBack, r.takenBackBy])).toEqual([
      [1800, true, "Max"],
      [1200, true, "Max"],
    ]);
    expect(list).toMatchObject({ totalCzk: 0, standing: 0 });
    expect(waivedStanding(back, "Storage settled")).toBe(0);
    // Waived anew at what was really given: the list says CZK 1,800.
    expect(waiversOf(record([...back, waiver("Storage settled", 1800, "2026-11-15T09:12:00Z")]), "2026-11", pragueDate)).toMatchObject({ totalCzk: 1800, standing: 1 });
    expect(waiverTakenBackDetail(3000)).toBe("waiver of CZK 3,000 taken back");
  });

  it("the customer pays after all, the line Pending already: the first waiver can be taken back and leaves the total", () => {
    const grew = { kind: "storageSettledGrew", label: storageGrewLabel(10, 15), at: at("2026-11-15T03:00:00Z"), by: "Warehouse" };
    const events = [waiver("Storage settled", 1200, "2026-11-10T09:00:00Z"), grew, tick(backToPendingLabel("Storage settled"), "2026-11-16T09:00:00Z", "Max")];
    expect(waiversOf(record(events), "2026-11", pragueDate)).toMatchObject({ totalCzk: 0, standing: 0, rows: [{ amountCzk: 1200, takenBack: true, takenBackBy: "Max" }] });
    // A waiver on the other line of the record is not touched.
    expect(waivedStanding([...events, waiver("Charges", 50, "2026-11-16T10:00:00Z")], "Charges")).toBe(50);
  });

  it("the storage clock setting the line back by itself takes no waiver back: a later waiver is on top", () => {
    const list = waiversOf(
      record([
        waiver("Storage settled", 500, "2026-11-10T09:00:00Z"),
        { kind: "storageSettledGrew", label: storageGrewLabel(5, 9), at: at("2026-11-14T03:00:00Z"), by: "Warehouse" },
        waiver("Storage settled", 400, "2026-11-14T10:00:00Z"),
      ]),
      "2026-11",
      pragueDate,
    );
    expect(list.rows.map((r) => r.takenBack)).toEqual([false, false]);
    expect(list).toMatchObject({ totalCzk: 900, standing: 2 });
  });

  it("is listed by the month it was made in, even when taken back in the next", () => {
    const rows = record([waiver("Charges", 99, "2026-10-20T10:00:00Z"), tick(backToPendingLabel("Charges"), "2026-11-02T10:00:00Z")]);
    expect(waiversOf(rows, "2026-10", pragueDate)).toMatchObject({ rows: [{ amountCzk: 99, takenBack: true }], totalCzk: 0, standing: 0 });
    expect(waiversOf(rows, "2026-11", pragueDate)).toEqual({ rows: [], totalCzk: 0, standing: 0 });
  });

  it("taking a waiver back is a manager's: the line's note says it was waived", () => {
    expect(isWaiverNote(settlementNote({ how: "waived", reason: "agreed with sales", amountCzk: 1240 }, "Max"))).toBe(true);
    expect(isWaiverNote("invoiced: FV2026001 · Eva")).toBe(false);
    expect(isWaiverNote("")).toBe(false);
    expect(waiverTakeBackDenied("Storage settled")).toBe("Storage settled was waived by a manager — only a manager takes the waiver back");
  });
});

// S4-06: FCL import cargo that left within free time could only be ticked "invoiced" (users typed "n/a") or waived at CZK 0.
describe('"nothing due" on Storage settled', () => {
  it("is anybody's answer while the storage clock shows no chargeable day", () => {
    expect(settlementOf("Storage settled", { how: "nothing_due" }, false, 0)).toEqual({ settlement: { how: "nothing_due" } });
    expect(settlementNote({ how: "nothing_due" }, "Eva")).toBe("nothing due: within free time · Eva");
    expect(settlementLabel("Storage settled", { how: "nothing_due" })).toBe("Storage settled: OK — nothing due (within free time)");
    expect(isSettlementNote("nothing due: within free time · Eva")).toBe(true);
    expect(isWaiverNote("nothing due: within free time · Eva")).toBe(false);
  });

  it("is refused once days are chargeable, when the clock is not known, and on the Charges line", () => {
    expect(settlementOf("Storage settled", { how: "nothing_due" }, true, 3)).toEqual({ refused: expect.stringMatching(/3 chargeable days are due/) });
    expect(settlementOf("Storage settled", { how: "nothing_due" }, true, 1)).toEqual({ refused: expect.stringMatching(/1 chargeable day is due/) });
    expect(settlementOf("Storage settled", { how: "nothing_due" }, true)).toEqual({ refused: expect.stringMatching(/could not be read/) });
    expect(settlementOf("Charges", { how: "nothing_due" }, true, 0)).toEqual({ refused: expect.stringMatching(/say how it is settled/) });
  });

  it("is named when a bare tick of Storage settled is refused, and the other answers work as before", () => {
    expect(settlementOf("Storage settled", undefined, true, 0)).toEqual({ refused: expect.stringMatching(/nothing due \(within free time\) or waived/) });
    expect(settlementOf("Charges", undefined, true)).toEqual({ refused: expect.stringMatching(/invoiced .* or waived/) });
    expect(settlementOf("Storage settled", { how: "invoiced", reference: "FV2026001" }, false, 4)).toEqual({ settlement: { how: "invoiced", reference: "FV2026001" } });
    expect(settlementOf("Storage settled", { how: "waived", reason: "agreed with sales", amountCzk: 0 }, false, 0)).toEqual({ denied: expect.stringMatching(/only a manager/) });
  });
});

// S4-Q2 (b): "invoiced" names a selling line of the job; a tick stands only for the days it settled.
describe("a selling line picked as the invoice reference", () => {
  it("reads as the line's text and amount, within the reference's length", () => {
    expect(sellingLineReference({ description: "Warehouse storage WCZ2026000045: 5 days after 7 free", amount: 1100, currency: "CZK" })).toBe("Warehouse storage WCZ2026000045: 5 days after 7 free — 1,100 CZK");
    const long = sellingLineReference({ description: "x".repeat(300), amount: 1234.5, currency: "EUR" });
    expect(long.length).toBeLessThanOrEqual(100);
    expect(long.endsWith("… — 1,234.5 EUR")).toBe(true);
    expect(sellingLineReference({ description: " ", amount: 0, currency: "CZK" })).toBe("selling line — 0 CZK");
    // It passes the same check a typed reference does.
    expect(settlementOf("Charges", { how: "invoiced", reference: long }, false)).toEqual({ settlement: { how: "invoiced", reference: long } });
  });
});

describe("Storage settled ticked by a person, and the cargo stays on", () => {
  const NOW = new Date("2026-10-23T10:00:00Z");
  // Received on 3 Oct, read on 23 Oct: day 21, 14 chargeable after 7 free.
  const rec = (over: Partial<StorageLineRecord> = {}): StorageLineRecord => ({
    visit: "výdej",
    handling: "Import",
    gateIn: null,
    gateOut: null,
    impRelease: null,
    leftAt: null,
    receivedAt: null,
    loadInDate: "2026-10-03",
    freeDays: null,
    measureCbm: 2,
    weightKg: 500,
    releaseGates: [{ g: "Storage settled", s: "OK", note: "invoiced: FV2026001 · Eva" }],
    events: [],
    ...over,
  });
  const settledAt = (days: number | undefined, label = "Storage settled: OK — invoiced: FV2026001") => ({ kind: "releaseGate", label, at: "2026-10-15T08:00:00Z", by: "Eva", ...(days === undefined ? {} : { days }) });

  it("goes back to Pending when the chargeable days grow beyond what was settled, saying both figures", () => {
    const m = rec({ events: [settledAt(5)] });
    expect(settledDays(m.events)).toBe(5);
    expect(storageReopening(m, NOW)).toEqual({ grown: true, settled: 5, days: 14 });
    expect(storageLineToReopen(m, NOW)).toBe(true);
    expect(storageGrewNote(5, 14)).toBe("storage grew to 14 chargeable days — 5 settled, settle the rest before the release");
    expect(storageGrewLabel(5, 14)).toBe("Storage settled back to Pending — storage grew to 14 chargeable days (5 settled)");
    expect(reopenedGates(m.releaseGates, storageGrewNote(5, 14))).toEqual([{ g: "Storage settled", s: "Pending", note: storageGrewNote(5, 14) }]);
  });

  it("stands while the days are those it settled, and again after it is settled anew", () => {
    expect(storageReopening(rec({ events: [settledAt(14)] }), NOW)).toBeNull();
    // Opened once by the clock, settled at 5, grown, settled again at 14: it stands; one more day opens it again.
    const again = [{ kind: "storageSettledReopened", label: "", at: "", by: "Warehouse" }, settledAt(5), { kind: "storageSettledGrew", label: "", at: "", by: "Warehouse" }, settledAt(14)];
    expect(storageReopening(rec({ events: again }), NOW)).toBeNull();
    expect(storageReopening(rec({ events: again }), new Date("2026-10-24T10:00:00Z"))).toEqual({ grown: true, settled: 14, days: 15 });
  });

  it("\"nothing due\" at no chargeable day opens again on the first chargeable one", () => {
    const m = rec({ loadInDate: "2026-10-20", events: [settledAt(0, "Storage settled: OK — nothing due (within free time)")] });
    expect(storageReopening(m, NOW)).toBeNull();
    expect(storageReopening(m, new Date("2026-10-28T10:00:00Z"))).toMatchObject({ grown: true, settled: 0 });
  });

  it("leaves a tick from before days were kept, a line set back to Pending by a person, and released cargo as they were", () => {
    expect(storageReopening(rec({ events: [settledAt(undefined)] }), NOW)).toBeNull();
    expect(settledDays([settledAt(5), { kind: "releaseGate", label: "Storage settled: back to Pending", at: "", by: "Eva" }])).toBeNull();
    expect(storageReopening(rec({ events: [settledAt(5)], impRelease: new Date("2026-10-22T08:00:00Z") }), NOW)).toBeNull();
    expect(storageReopening(rec({ events: [settledAt(5)], releaseGates: [{ g: "Storage settled", s: "Pending", note: "" }] }), NOW)).toBeNull();
    // Nobody ticked it: the old rule, once.
    expect(storageReopening(rec({ releaseGates: [{ g: "Storage settled", s: "OK", note: "" }] }), NOW)).toEqual({ grown: false });
    expect(storageReopening(rec({ events: [{ kind: "storageSettledReopened", label: "", at: "", by: "Warehouse" }] }), NOW)).toBeNull();
  });
});

// Review of fix step 4, B-M4: the "storage grew" note was written and never shown.
describe("the note of a line the clock set back because the days grew", () => {
  it("says what the line said when it was settled, and is told from the clock's other notes", () => {
    expect(storageGrewNote(9, 23, "invoiced: FV2026001 · Eva")).toBe("storage grew to 23 chargeable days — 9 settled (invoiced: FV2026001 · Eva), settle the rest before the release");
    expect(storageGrewNote(9, 23)).toBe("storage grew to 23 chargeable days — 9 settled, settle the rest before the release");
    expect(isStorageGrewNote(storageGrewNote(9, 23, "waived CZK 1,080 — agreed · Max"))).toBe(true);
    expect(isStorageGrewNote("storage chargeable — settle it before the release")).toBe(false);
    expect(isStorageGrewNote("within free time")).toBe(false);
    expect(isStorageGrewNote("")).toBe(false);
  });
});

// Review of fix step 4, B-M5: "invoiced: ok" passed, and a picked storage line settled more days than it bills.
describe("\"invoiced\" names a selling line of the job", () => {
  it("a typed invoice number is not taken from a user when the job has selling lines", () => {
    expect(typedReferenceRefusal("Storage settled", 3, false)).toBe("Storage settled: pick the selling line of the job it is on — a typed invoice number is taken from a manager only");
    expect(typedReferenceRefusal("Charges", 1, false)).toMatch(/^Charges: pick the selling line/);
  });

  it("is taken as before from a manager, for a job with no selling line, a record with no job, and when Invoicing can't be asked", () => {
    expect(typedReferenceRefusal("Charges", 3, true)).toBeNull();
    expect(typedReferenceRefusal("Charges", 0, false)).toBeNull();
    expect(typedReferenceRefusal("Charges", null, false)).toBeNull();
  });

  // (Review of fix step 4: it said to add the days on the card, which adds nothing to a line already on Selling.)
  it("the record's own storage line settles the days it covers: more on the clock is refused, saying how many and what to change", () => {
    expect(storageLineShortRefusal(9, 12)).toBe("Storage settled: the storage line covers 9 chargeable days, the clock shows 12 — change the line on Costs Breakdown to take in the 3 days since, or a manager waives them");
    expect(storageLineShortRefusal(1, 2)).toMatch(/covers 1 chargeable day, the clock shows 2 — change the line on Costs Breakdown to take in the 1 day since/);
    expect(storageLineShortRefusal(12, 12)).toBeNull();
    expect(storageLineShortRefusal(13, 12)).toBeNull();
  });

  // Review of fix step 4: Storage settled was ticked "invoiced" on another gate record's storage line of the same job.
  it("a line the warehouse added for another gate record of the job is not this record's", () => {
    const mine = "27e6061e-7274-4e4b-9807-f0d254018d38";
    const other = "9d1c2a40-5f6e-4b7a-8c9d-0e1f2a3b4c5d";
    expect(otherRecordLineRefusal("Storage settled", `warehouse:${other}:storage`, mine)).toBe(
      "Storage settled: that selling line bills another gate record of the job — pick this record's line, or one the job's Selling holds for it",
    );
    expect(otherRecordLineRefusal("Charges", `warehouse:${other}:stripping`, mine)).toMatch(/^Charges: that selling line bills another gate record/);
    expect(otherRecordLineRefusal("Storage settled", `warehouse:${mine}:storage`, mine.toUpperCase())).toBeNull();
    // A line no warehouse charge made (the quote's, one typed by hand) names no record.
    expect(otherRecordLineRefusal("Storage settled", "", mine)).toBeNull();
  });
});
