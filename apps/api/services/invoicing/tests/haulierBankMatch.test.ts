import { describe, expect, it } from "vitest";
import { documentsTotal, matchOutgoing, plainName, prepareDocuments, REASON_ACCOUNT, REASON_AMOUNT, REASON_CREDIT, REASON_NUMBER, symbolOf, type OutgoingEntry, type PayableDocument } from "../lib/haulierBankMatch";

const doc = (over: Partial<PayableDocument> = {}): PayableDocument => ({
  id: "a",
  invoiceNumber: "FV 2026/0123",
  haulierCustomerId: "h1",
  haulierName: "Dopravce Novák s.r.o.",
  creditNote: false,
  issueDate: "2026-11-01",
  dueDate: "2026-12-01",
  totalGross: 12_100,
  currency: "CZK",
  bankAccount: "19-2000145399/0800",
  state: "to_pay",
  paidOn: null,
  paidBy: "",
  bankEntryId: null,
  version: 2,
  ...over,
});
const out = (over: Partial<OutgoingEntry> = {}): OutgoingEntry => ({
  id: "e1",
  amount: 12_100,
  currency: "CZK",
  day: "2026-12-02",
  variableSymbol: "",
  endToEndId: "",
  message: "",
  counterpartyName: "",
  counterpartyAccount: "",
  ...over,
});
const match = (entry: OutgoingEntry, ...docs: PayableDocument[]) => matchOutgoing(entry, prepareDocuments(docs));

describe("money out matched to haulier invoices (Owl Council 4, step 8)", () => {
  it("finds the invoice by its number, by its digits as the variable symbol, and by the haulier's account", () => {
    expect(match(out({ message: "uhrada FV2026/0123" }), doc())).toMatchObject({ state: "waiting", suggested: ["a"], candidates: [{ reasons: [REASON_NUMBER, REASON_AMOUNT] }] });
    expect(match(out({ variableSymbol: "0020260123" }), doc())).toMatchObject({ state: "waiting", suggested: ["a"] });
    // The bank writes the IBAN, the invoice the domestic form: one account.
    expect(match(out({ counterpartyAccount: "CZ6508000000192000145399" }), doc())).toMatchObject({ state: "waiting", suggested: ["a"], candidates: [{ reasons: [REASON_AMOUNT, REASON_ACCOUNT] }] });
    expect(match(out({ counterpartyName: "DOPRAVCE NOVAK, spol. s r.o." }), doc({ haulierName: "Dopravce Novák s.r.o." })).state).toBe("waiting");
  });

  it("the same amount alone is no match: a rent of 12,100 is not a haulier's invoice", () => {
    expect(match(out({ counterpartyName: "Pronajímatel a.s." }), doc()).state).toBe("none");
  });

  it("a short variable symbol needs the account, the name or the amount to agree", () => {
    const short = doc({ invoiceNumber: "F12" });
    expect(match(out({ variableSymbol: "12", amount: 500 }), short).state).toBe("none");
    expect(match(out({ variableSymbol: "12" }), short).state).toBe("waiting");
    expect(match(out({ variableSymbol: "12", amount: 500, counterpartyAccount: "19-2000145399/0800" }), short).suggested).toEqual(["a"]);
  });

  it("never another currency, nor an invoice issued after the payment", () => {
    expect(match(out({ message: "FV2026/0123", currency: "EUR" }), doc()).state).toBe("none");
    expect(match(out({ message: "FV2026/0123" }), doc({ issueDate: "2026-12-03" })).state).toBe("none");
  });

  it("ticks several invoices, and a credit note taken off, when they add up to the payment", () => {
    const b = doc({ id: "b", invoiceNumber: "FV 2026/0124", totalGross: 2_900 });
    const credit = doc({ id: "c", invoiceNumber: "DB 2026/0007", creditNote: true, totalGross: 1_000, bankAccount: "" });
    const account = "19-2000145399/0800";
    expect([...match(out({ amount: 15_000, counterpartyAccount: account }), doc(), b).suggested].sort()).toEqual(["a", "b"]);
    const net = match(out({ amount: 11_100, message: "FV2026/0123" }), doc(), credit);
    expect([...net.suggested].sort()).toEqual(["a", "c"]);
    expect(net.candidates.find((c) => c.doc.id === "c")!.reasons).toEqual([REASON_CREDIT]);
    // The haulier's account alone, and nothing adds up: proposed, none ticked.
    expect(match(out({ amount: 777, counterpartyAccount: account }), doc(), b)).toMatchObject({ state: "waiting", suggested: [] });
    expect(documentsTotal([doc(), b, credit])).toBe(14_000);
  });

  it("two invoices of the same amount: none is ticked, the manager chooses", () => {
    expect(match(out({ counterpartyAccount: "19-2000145399/0800" }), doc(), doc({ id: "b", invoiceNumber: "FV 2026/0124" })).suggested).toEqual([]);
  });

  it("a credit note alone was never paid by us", () => {
    expect(match(out({ message: "DB2026/0007", amount: 1_000 }), doc({ invoiceNumber: "DB 2026/0007", creditNote: true, totalGross: 1_000 })).state).toBe("none");
  });

  it("says what was paid before its approval, and what was noted by hand already", () => {
    expect(match(out({ message: "FV2026/0123" }), doc({ state: "not_approved" }))).toMatchObject({ state: "waiting", candidates: [], notApproved: [{ id: "a" }] });
    const byHand = doc({ state: "by_hand", paidOn: "2026-12-01" });
    const other = doc({ id: "b", invoiceNumber: "FV 2026/0199", totalGross: 5_000 });
    // The haulier's other invoice on the same account does not make it wait.
    expect(match(out({ message: "FV2026/0123", counterpartyAccount: "19-2000145399/0800" }), byHand, other)).toMatchObject({ state: "by_hand", candidates: [], byHand: [{ id: "a" }] });
    expect(match(out({ message: "FV2026/0123" }), doc({ state: "by_hand", paidOn: "2026-11-05" })).state).toBe("none");
  });

  it("what the payment names decides: the haulier's other invoices of the same amount say nothing (live try)", () => {
    const account = "19-2000145399/0800";
    const same = [doc({ id: "n", invoiceNumber: "FV 2026/0500", state: "not_approved" }), doc({ id: "h", invoiceNumber: "FV 2026/0501", state: "by_hand", paidOn: "2026-12-01" })];
    expect(match(out({ message: "FV2026/0123", counterpartyAccount: account }), doc(), ...same)).toMatchObject({ state: "waiting", suggested: ["a"], notApproved: [], byHand: [] });
    expect(match(out({ message: "FV2026/0501", counterpartyAccount: account }), doc(), ...same)).toMatchObject({ state: "by_hand", candidates: [], byHand: [{ id: "h" }] });
    // Nothing named: an invoice to pay of that amount goes first, then one noted by hand, then one not approved.
    expect(match(out({ counterpartyAccount: account }), doc(), ...same)).toMatchObject({ state: "waiting", suggested: ["a"], notApproved: [], byHand: [] });
    expect(match(out({ counterpartyAccount: account }), ...same)).toMatchObject({ state: "by_hand", notApproved: [] });
    expect(match(out({ counterpartyAccount: account }), same[0]!)).toMatchObject({ state: "waiting", notApproved: [{ id: "n" }] });
  });

  it("an entry Trucking has as a payment is noted, whatever else fits", () => {
    expect(match(out({ message: "FV2026/0123" }), doc(), doc({ id: "n", state: "noted", bankEntryId: "e1", paidOn: "2026-12-02" }))).toMatchObject({ state: "noted", candidates: [], noted: [{ id: "n" }] });
  });

  it("reads numbers and names as Czech payments write them", () => {
    expect(symbolOf("FV 2026/0123")).toBe("20260123");
    expect(symbolOf("2026-11-0000123456")).toBe("0000123456");
    expect(plainName("Dopravce Novák, spol. s r.o.")).toBe("dopravce novak");
    expect(plainName("s.r.o.")).toBe("");
  });
});
