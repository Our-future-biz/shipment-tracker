import { describe, expect, it } from "vitest";
import { APIError, ErrCode } from "@/lib/api/client";
import {
  addAllocation,
  checkAllocations,
  countsText,
  entryStatusLabel,
  entryStatusTone,
  fileProblem,
  firstEntryTab,
  freeAmount,
  haulierCheck,
  haulierListNote,
  haulierShownFirst,
  ignoreProblem,
  inEntryTab,
  isOpenEntry,
  notedAlreadyOf,
  notedAlreadyReason,
  settledText,
  unknownAccountOf,
  withFreshFacts,
  periodText,
  prefillAllocations,
  startAmount,
  type AllocationRow,
  type InvoiceChoice,
} from "./bank";

const inv = (over: Partial<InvoiceChoice> = {}): InvoiceChoice => ({
  invoiceId: "i1",
  number: "2026CZ00000028-001",
  customer: "ACME s.r.o.",
  currency: "CZK",
  leftToPay: 1000,
  version: 3,
  ...over,
});
const row = (over: Partial<AllocationRow> = {}): AllocationRow => ({ ...inv(), amountText: "1000.00", ...over });
const money = (amount: number) => ({ amount, reopened: false, unallocated: 0 });
const entry = { ...money(1500), currency: "CZK" };

describe("entry words", () => {
  it("says money out and reversals are not customer payments", () => {
    expect(entryStatusLabel({ status: "not_incoming", credit: false })).toBe("Money out (not a customer payment)");
    expect(entryStatusLabel({ status: "not_incoming", credit: true })).toBe("Not a customer payment (a reversal)");
    expect(entryStatusLabel({ status: "proposed", credit: true })).toBe("To confirm");
    expect(entryStatusLabel({ status: "ignored", credit: true })).toBe("Set aside");
  });
  it("is open only for money in still to decide", () => {
    expect(isOpenEntry({ status: "proposed", credit: true })).toBe(true);
    expect(isOpenEntry({ status: "no_match", credit: true })).toBe(true);
    expect(isOpenEntry({ status: "confirmed", credit: true })).toBe(false);
    expect(isOpenEntry({ status: "proposed", credit: false })).toBe(false);
  });
  it("writes a period and counts", () => {
    expect(periodText("2026-11-01", "2026-11-30")).toBe("01.11.2026 – 30.11.2026");
    expect(periodText("2026-11-01", "2026-11-01")).toBe("01.11.2026");
    expect(periodText(null, null)).toBe("—");
    expect(countsText({ toDecide: 2, confirmed: 1, ignored: 0, notIncoming: 3, seenBefore: 0 })).toBe("2 to decide · 1 confirmed · 3 money out (not customer payments)");
    expect(countsText({ toDecide: 0, confirmed: 0, ignored: 0, notIncoming: 0, seenBefore: 0 })).toBe("No entries");
  });
  it("says what is settled beside what waits, and No entries only of an empty statement", () => {
    const none = { toDecide: 0, hauliersToDecide: 0, hauliersTwice: 0, returned: 0, confirmed: 0, ignored: 0, notIncoming: 0, seenBefore: 0 };
    expect(settledText(none)).toBe("No entries");
    expect(settledText({ ...none, toDecide: 1 })).toBe("");
    expect(settledText({ ...none, notIncoming: 2, hauliersToDecide: 1, returned: 1 })).toBe("");
    expect(settledText({ ...none, toDecide: 1, confirmed: 2 })).toBe("2 confirmed");
  });
});

describe("prefill and adding invoices", () => {
  it("starts with the best candidate at min(entry, left to pay)", () => {
    expect(prefillAllocations(money(1500), [inv({ leftToPay: 1000 }), inv({ invoiceId: "i2" })])).toEqual([{ ...inv({ leftToPay: 1000 }), amountText: "1000.00" }]);
    expect(prefillAllocations(money(400.5), [inv({ leftToPay: 1000 })])[0]!.amountText).toBe("400.50");
    expect(prefillAllocations(money(400), [])).toEqual([]);
  });
  it("gives a second invoice what is left of the entry", () => {
    const rows = addAllocation([row({ amountText: "1000" })], entry, inv({ invoiceId: "i2", number: "B", leftToPay: 800 }));
    expect(rows[1]!.amountText).toBe("500.00");
    expect(addAllocation(rows, entry, inv({ invoiceId: "i2" }))).toHaveLength(2);
    expect(startAmount(100, 100, 50)).toBe("");
    expect(startAmount(100, 120, 50)).toBe("");
  });
});

describe("checkAllocations", () => {
  it("sends the items with the receivable versions when all holds", () => {
    const c = checkAllocations(entry, [row({ amountText: "1000" }), row({ invoiceId: "i2", number: "B", leftToPay: 600, version: 7, amountText: "499,50" })]);
    expect(c.problem).toBe("");
    expect(c.total).toBe(1499.5);
    expect(c.rest).toBe(0.5);
    expect(c.items).toEqual([
      { invoiceId: "i1", receivableVersion: 3, amount: 1000 },
      { invoiceId: "i2", receivableVersion: 7, amount: 499.5 },
    ]);
  });
  it("refuses together more than the entry", () => {
    const c = checkAllocations(entry, [row({ amountText: "1000" }), row({ invoiceId: "i2", number: "B", amountText: "500.01" })]);
    expect(c.problem).toBe("Together more than the payment (1,500.00 CZK)");
    expect(c.items).toEqual([]);
    expect(c.rest).toBe(-0.01);
  });
  it("refuses more than is left to pay on an invoice", () => {
    expect(checkAllocations(entry, [row({ amountText: "1000.01" })]).problem).toBe("More than is left to pay on 2026CZ00000028-001 (1,000.00 CZK)");
  });
  it("leaves the rest of the entry on no invoice", () => {
    const c = checkAllocations(entry, [row({ amountText: "1000" })]);
    expect(c.problem).toBe("");
    expect(c.rest).toBe(500);
  });
  it("refuses nothing chosen, twice the same, no amount, a bad amount, zero and another currency", () => {
    expect(checkAllocations(entry, []).problem).toBe("Choose at least one invoice this payment pays");
    expect(checkAllocations(entry, [row({ amountText: "1" }), row({ amountText: "2" })]).problem).toBe("An invoice is chosen twice: give it one amount");
    expect(checkAllocations(entry, [row({ amountText: " " })]).problem).toBe("Give the amount paid on 2026CZ00000028-001");
    expect(checkAllocations(entry, [row({ amountText: "1.234" })]).problem).toBe("The amount on 2026CZ00000028-001 must be a number with at most 2 decimals");
    expect(checkAllocations(entry, [row({ amountText: "0" })]).problem).toBe("Each amount must be above 0");
    expect(checkAllocations(entry, [row({ currency: "EUR", amountText: "10" })]).problem).toBe("2026CZ00000028-001 is in EUR, the payment in CZK");
  });
});

describe("a reopened entry", () => {
  // A 10,000 payment confirmed before, 6,000 of it still on an invoice and 4,000 taken back: only the 4,000 is free.
  const reopened = { amount: 10000, currency: "CZK", reopened: true, unallocated: 4000 };
  it("is decided again only for the part still free", () => {
    expect(freeAmount(reopened)).toBe(4000);
    expect(freeAmount(entry)).toBe(1500);
  });
  it("prefills and adds at most what is free", () => {
    const rows = prefillAllocations(reopened, [inv({ leftToPay: 9000 })]);
    expect(rows[0]!.amountText).toBe("4000.00");
    expect(addAllocation([row({ leftToPay: 9000, amountText: "3000" })], reopened, inv({ invoiceId: "i2", leftToPay: 9000 }))[1]!.amountText).toBe("1000.00");
  });
  it("refuses together more than what is free, in the server's words", () => {
    const c = checkAllocations(reopened, [row({ leftToPay: 9000, amountText: "9000" })]);
    expect(c.problem).toBe("Together more than the payment (4,000.00 CZK)");
    expect(c.items).toEqual([]);
    expect(checkAllocations(reopened, [row({ leftToPay: 9000, amountText: "4000" })])).toMatchObject({ problem: "", total: 4000, rest: 0 });
  });
});

describe("tabs and fresh facts", () => {
  it("lists each entry under its tab", () => {
    expect(inEntryTab({ status: "no_match", credit: true }, "decide")).toBe(true);
    expect(inEntryTab({ status: "not_incoming", credit: false }, "out")).toBe(true);
    expect(inEntryTab({ status: "not_incoming", credit: false }, "decide")).toBe(false);
    expect(inEntryTab({ status: "confirmed", credit: true }, "all")).toBe(true);
    expect(firstEntryTab([{ status: "confirmed", credit: true }])).toBe("all");
    expect(firstEntryTab([{ status: "proposed", credit: true }])).toBe("decide");
  });
  it("checks against each invoice as it is now, keeping the typed amount", () => {
    const fresh = new Map([["i1", inv({ leftToPay: 300, version: 4 })]]);
    const rows = withFreshFacts([row({ amountText: "400" }), row({ invoiceId: "gone", number: "G" })], fresh);
    expect(rows[0]).toMatchObject({ leftToPay: 300, version: 4, amountText: "400" });
    expect(rows[1]).toMatchObject({ invoiceId: "gone", leftToPay: 1000, version: 3 });
    expect(checkAllocations(entry, rows.slice(0, 1)).problem).toBe("More than is left to pay on 2026CZ00000028-001 (300.00 CZK)");
  });
});

describe("files and reasons", () => {
  it("takes an .xml file up to 10 MB", () => {
    expect(fileProblem({ name: "vypis.XML", size: 10 })).toBe("");
    expect(fileProblem({ name: "vypis.pdf", size: 10 })).toBe("Choose the bank's CAMT.053 statement: an .xml file");
    expect(fileProblem({ name: "a.xml", size: 0 })).toBe("The file is empty");
    expect(fileProblem({ name: "a.xml", size: 10 * 1024 * 1024 + 1 })).toBe("The file is larger than 10 MB");
  });
  it("needs a reason to set aside", () => {
    expect(ignoreProblem(" ab ")).toBe("Say why this entry is set aside");
    expect(ignoreProblem("Our own transfer")).toBe("");
  });
});

describe("money out that paid hauliers (Owl Council 4, step 8)", () => {
  const out = (state: "noted" | "waiting" | "by_hand" | "from_bank" | "none") => ({ status: "not_incoming" as const, credit: false, haulier: { state } });
  it("waits under To decide, and says what it is", () => {
    expect(inEntryTab(out("waiting"), "decide")).toBe(true);
    expect(inEntryTab(out("waiting"), "out")).toBe(false);
    expect(inEntryTab(out("noted"), "decide")).toBe(false);
    expect(firstEntryTab([out("none"), out("waiting")])).toBe("decide");
    expect(["waiting", "noted", "by_hand", "from_bank", "none"].map((s) => entryStatusLabel(out(s as "noted")))).toEqual([
      "Haulier payment to confirm",
      "Haulier paid",
      "Haulier paid, noted by hand",
      "Haulier paid already: twice?",
      "Money out (not a customer payment)",
    ]);
    expect(entryStatusLabel({ ...out("waiting"), status: "ignored" })).toBe("Set aside");
  });
  it("the list says when its haulier counts are not whole: Trucking not read, or more money out than it counts (review of system-29)", () => {
    expect(haulierListNote({ hauliersRead: true, hauliersCapped: false })).toBe("");
    expect(haulierListNote({ hauliersRead: false, hauliersCapped: false })).toMatch(/^Trucking could not be read/);
    expect(haulierListNote({ hauliersRead: true, hauliersCapped: true })).toMatch(/more haulier payments to confirm than it says here/);
    // Not read says it all: nothing was counted.
    expect(haulierListNote({ hauliersRead: false, hauliersCapped: true })).toMatch(/^Trucking could not be read/);
  });
  it("says a second payment of what was paid from another entry, in amber (review of system-29)", () => {
    expect(entryStatusTone(out("from_bank"))).toBe("amber");
    expect(entryStatusTone(out("by_hand"))).toBe("slate");
    expect(inEntryTab(out("from_bank"), "decide")).toBe(true);
  });
  it("shows what fits first, all of them when nothing fits", () => {
    const candidates = [{ id: "a" }, { id: "b" }];
    expect([...haulierShownFirst({ candidates, suggested: ["a"], notApproved: [] })]).toEqual(["a"]);
    expect([...haulierShownFirst({ candidates, suggested: [], notApproved: [] })]).toEqual(["a", "b"]);
    expect([...haulierShownFirst({ candidates, suggested: [], notApproved: [{}] })]).toEqual([]);
  });
  it("adds up what is ticked, credit notes taken off, and says what is missing", () => {
    const docs = [
      { id: "a", version: 2, total: 12100.1, creditNote: false },
      { id: "c", version: 1, total: 1000, creditNote: true },
    ];
    expect(haulierCheck(11100.1, docs, ["a", "c"])).toEqual({ problem: "", total: 11100.1, off: 0, items: [{ id: "a", version: 2 }, { id: "c", version: 1 }] });
    expect(haulierCheck(12000, docs, ["a"])).toMatchObject({ problem: "", off: -100.1 });
    expect(haulierCheck(12000, docs, []).problem).toMatch(/at least one/);
    expect(haulierCheck(1000, docs, ["c"]).problem).toMatch(/not less/);
  });
});

describe("what else waits (Finance mock test)", () => {
  const back = (done: boolean) => ({ status: "not_incoming" as const, credit: false, haulier: null, returned: { done } });
  it("a payment that came back waits until it is taken back; nothing paid is said as that", () => {
    expect(inEntryTab(back(false), "decide")).toBe(true);
    expect(inEntryTab(back(true), "out")).toBe(true);
    expect([entryStatusLabel(back(false)), entryStatusTone(back(false)), entryStatusTone(back(true))]).toEqual(["Customer payment that came back", "amber", "green"]);
    expect(entryStatusLabel({ status: "not_incoming", credit: true, amount: 0 })).toBe("Nothing paid (0.00)");
  });
  it("an overpaid entry stays confirmed, in amber, and only its rest is decided", () => {
    const over = { status: "confirmed" as const, credit: true, amount: 2000, unallocated: 500, reopened: false };
    expect([entryStatusTone(over), inEntryTab(over, "confirmed"), inEntryTab(over, "decide")]).toEqual(["amber", true, false]);
    expect(freeAmount(over)).toBe(500);
  });
  it("every entry is under one tab beside All", () => {
    const all = [
      back(false),
      back(true),
      { status: "ignored" as const, credit: false },
      { status: "ignored" as const, credit: true },
      { status: "not_incoming" as const, credit: true },
      { status: "proposed" as const, credit: true },
      { status: "confirmed" as const, credit: true },
      ...(["waiting", "from_bank", "noted", "none"] as const).map((state) => ({ status: "not_incoming" as const, credit: false, haulier: { state } })),
    ];
    for (const e of all) expect((["decide", "confirmed", "ignored", "out"] as const).filter((t) => inEntryTab(e, t))).toHaveLength(1);
  });
  it("counts what is settled without the money out that waits", () => {
    const c = { toDecide: 2, confirmed: 1, ignored: 0, notIncoming: 5, seenBefore: 0, hauliersToDecide: 1, hauliersTwice: 1, returned: 1 };
    expect(settledText(c)).toBe("1 confirmed · 2 money out (not customer payments)");
  });
  it("says the days in the way, and never takes a negative amount off the total", () => {
    const e = { ...entry, day: "2026-11-17", today: "2026-11-20" };
    expect(checkAllocations({ ...e, day: "2026-11-21" }, [row()]).problem).toBe("The bank booked this on 21.11.2026, after today: confirm it on that day");
    expect(checkAllocations(e, [row({ payableFrom: "2026-11-18" })]).problem).toMatch(/^This was booked on 17\.11\.2026, before 2026CZ00000028-001 could be paid \(18\.11\.2026\)/);
    expect(checkAllocations(e, [row({ payableFrom: "2026-11-17" })]).problem).toBe("");
    expect(checkAllocations(e, [row(), row({ invoiceId: "i2", amountText: "-500" })])).toMatchObject({ problem: "Each amount must be above 0", total: 1000 });
  });
  it("reads what a refusal asks, and nothing from any other error", () => {
    const refusal = (details: unknown, code = ErrCode.FailedPrecondition) => new APIError(400, { code, message: "no", details } as never);
    const noted = [{ invoiceId: "i", number: "INV-1", amount: 1, currency: "CZK", paidOn: "2026-11-16", by: "", from: "hand" as const }];
    expect(notedAlreadyOf(refusal({ notedAlready: noted }))).toEqual(noted);
    expect(notedAlreadyOf(refusal({}))).toBeNull();
    expect(notedAlreadyOf(new Error("x"))).toBeNull();
    expect(unknownAccountOf(refusal({ unknownAccount: "CZ65" }))).toBe("CZ65");
    expect(unknownAccountOf(refusal({ unknownAccount: "CZ65" }, ErrCode.Unavailable))).toBe("");
    expect(notedAlreadyReason([...noted, ...noted])).toBe("Noted by hand already on INV-1");
  });
});
