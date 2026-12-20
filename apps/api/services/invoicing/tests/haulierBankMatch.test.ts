import { describe, expect, it } from "vitest";
import { matchOutgoing, namesIn, plainName, prepareDocuments, REASON_ACCOUNT, REASON_AMOUNT, REASON_CREDIT, REASON_NUMBER, symbolOf, type DocumentNames, type OutgoingEntry, type PayableDocument } from "../lib/haulierBankMatch";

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
  paidFrom: "",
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
/**
 * Whether Trucking hands a document paid from another bank entry over for these names: the rule of its
 * haulierInvoice.repository forBank (its number's last six characters as compared, or its symbol without leading zeros).
 */
const lookedUp = (names: DocumentNames, number: string) =>
  names.numberEnds.includes(number.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(-6)) || names.symbols.includes(symbolOf(number).replace(/^0+/, ""));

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
  });

  it("one payment pays one haulier: only its own credit notes are taken off, and two hauliers' documents are never ticked together", () => {
    const account = "19-2000145399/0800";
    // Two hauliers paid into one account (a factoring company's): the other one's invoice and credit note are in reach.
    const theirs = doc({ id: "b", invoiceNumber: "FV 2026/0777", haulierCustomerId: "h2", haulierName: "Gama s.r.o.", totalGross: 2_900 });
    const theirCredit = doc({ id: "c2", invoiceNumber: "DB 2026/0009", haulierCustomerId: "h2", haulierName: "Gama s.r.o.", creditNote: true, totalGross: 1_000 });
    const paid = match(out({ amount: 11_100, message: "FV2026/0123", counterpartyAccount: account }), doc(), theirs, theirCredit);
    expect(paid.candidates.map((c) => c.doc.id)).toContain("c2");
    expect(paid.suggested).toEqual(["a"]);
    // Nothing named, and only both hauliers' invoices together come to the payment: none is ticked.
    expect(match(out({ amount: 15_000, counterpartyAccount: account }), doc(), theirs).suggested).toEqual([]);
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

  it("a payment that names an invoice not approved ticks none of the haulier's others: the payee and the amount decide only when nothing is named", () => {
    const account = "19-2000145399/0800";
    const named = doc({ id: "n", invoiceNumber: "FV 2026/0500", state: "not_approved" });
    expect(match(out({ message: "uhrada FV2026/0500", counterpartyAccount: account }), doc(), named)).toMatchObject({
      state: "waiting",
      suggested: [],
      candidates: [{ doc: { id: "a" }, reasons: [REASON_AMOUNT, REASON_ACCOUNT] }],
      notApproved: [{ id: "n" }],
    });
    // Named by its variable symbol: the same.
    expect(match(out({ variableSymbol: "20260500", counterpartyAccount: account }), doc(), named)).toMatchObject({ suggested: [], notApproved: [{ id: "n" }] });
  });

  it("an entry Trucking has as a payment is noted, whatever else fits", () => {
    expect(match(out({ message: "FV2026/0123" }), doc(), doc({ id: "n", state: "noted", bankEntryId: "e1", paidOn: "2026-12-02" }))).toMatchObject({ state: "noted", candidates: [], noted: [{ id: "n" }] });
  });

  it("a second payment of an invoice noted from another entry says it was paid from the bank already, as one noted by hand does (review of system-29)", () => {
    const account = "19-2000145399/0800";
    const pays = (id: string, over: Partial<OutgoingEntry> = {}) =>
      out({ id, day: "2026-12-03", variableSymbol: "20260123", message: "FV2026/0123", counterpartyName: "Dopravce Novák s.r.o.", counterpartyAccount: account, ...over });
    // Noted from E1 of the same statement: E1 is its payment, E2 pays it again.
    const fromE1 = doc({ state: "noted", paidOn: "2026-12-02", paidBy: "Jana", bankEntryId: "E1", paidFrom: "Bank statement december.xml" });
    const docs = prepareDocuments([fromE1, doc({ id: "b", invoiceNumber: "FV 2026/0124" })]);
    expect(matchOutgoing(pays("E1"), docs)).toMatchObject({ state: "noted", noted: [{ id: "a" }] });
    expect(matchOutgoing(pays("E2"), docs)).toMatchObject({ state: "from_bank", candidates: [], suggested: [], fromBank: [{ id: "a", paidFrom: "Bank statement december.xml" }] });
    // Noted from an entry of another statement, a month before: the same.
    const earlier = doc({ state: "from_bank", paidOn: "2026-11-02", bankEntryId: "E0", paidFrom: "Bank statement november.xml" });
    expect(match(pays("E2", { variableSymbol: "", counterpartyAccount: "" }), earlier)).toMatchObject({ state: "from_bank", fromBank: [{ id: "a" }] });
    // Not named: the same amount to the same haulier is another payment, not this invoice's second one.
    expect(match(pays("E2", { variableSymbol: "", message: "" }), earlier).state).toBe("none");
    expect(match(pays("E2", { variableSymbol: "", message: "" }), earlier, doc({ id: "b", invoiceNumber: "FV 2026/0124" }))).toMatchObject({ state: "waiting", suggested: ["b"], fromBank: [] });
    // Named beside an invoice not approved: both are said, and nothing is ticked.
    const open = doc({ id: "n", invoiceNumber: "FV 2026/0500", state: "not_approved" });
    expect(match(pays("E2", { variableSymbol: "", message: "FV2026/0123 FV2026/0500" }), earlier, open)).toMatchObject({ state: "waiting", suggested: [], notApproved: [{ id: "n" }], fromBank: [{ id: "a" }] });
  });

  it("asks Trucking for a document paid from the bank long before by what the payment names, so its second payment is said (re-review of system-29)", () => {
    const account = "19-2000145399/0800";
    // E2 pays FV 2026/0400 again; FV 2026/0400 was noted paid from E1 on 5.11, long before this statement's handSince.
    const e2 = out({ id: "E2", day: "2026-12-03", variableSymbol: "20260400", message: "uhrada FV2026/0400", counterpartyName: "Alfa Trans", counterpartyAccount: account });
    const names = namesIn([e2]);
    expect(names).toEqual({ numberEnds: expect.arrayContaining(["260400"]), symbols: ["20260400"] });
    // Pieces of plain words are not asked for.
    expect(names.numberEnds.every((piece) => /^[A-Z0-9]{6}$/.test(piece) && /\d/.test(piece))).toBe(true);
    expect(lookedUp(names, "FV 2026/0400")).toBe(true);
    expect(lookedUp(names, "FV 2026/0455")).toBe(false);
    // By its number alone, or its symbol alone, the same.
    expect(lookedUp(namesIn([{ ...e2, variableSymbol: "" }]), "FV 2026/0400")).toBe(true);
    expect(lookedUp(namesIn([{ ...e2, message: "" }]), "FV 2026/0400")).toBe(true);
    // Handed over, it is said; the haulier's other invoice of the same amount on the same account is not ticked.
    const a = doc({ id: "A", invoiceNumber: "FV 2026/0400", haulierName: "Alfa Trans", bankAccount: account, state: "from_bank", paidOn: "2026-11-05", bankEntryId: "E1", paidFrom: "Bank statement november.xml" });
    const b = doc({ id: "B", invoiceNumber: "FV 2026/0455", haulierName: "Alfa Trans", bankAccount: account, dueDate: "2026-12-10" });
    expect(match(e2, a, b)).toMatchObject({ state: "from_bank", suggested: [], fromBank: [{ id: "A" }] });
    // What it was before: without A, B was ticked.
    expect(match(e2, b)).toMatchObject({ state: "waiting", suggested: ["B"], fromBank: [] });
  });

  it("looks only at the documents in reach, and answers as if it had looked at every one (review of step 8)", () => {
    // A made-up month: 40 hauliers, 600 documents of every kind, 400 payments written every way a payment is written.
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    const number = (k: number) => [`FV 2026/${String(k).padStart(4, "0")}`, `${2026000 + k}`, `F${k}`, `DB-${String(k).padStart(6, "0")}`, `26${k}A`][k % 5]!;
    const docs = Array.from({ length: 600 }, (_, k) => {
      // An odd count: the generator's lowest bits repeat themselves.
      const state = (["to_pay", "to_pay", "to_pay", "not_approved", "by_hand", "from_bank", "noted"] as const)[rnd(7)]!;
      return doc({
        id: `d${k}`,
        invoiceNumber: number(k),
        haulierCustomerId: `h${k % 40}`,
        haulierName: `Dopravce ${k % 40} s.r.o.`,
        bankAccount: k % 7 ? `${1000000 + (k % 40)}/0800` : "",
        creditNote: k % 11 === 0,
        totalGross: 1000 + rnd(30) * 100,
        currency: k % 13 ? "CZK" : "EUR",
        issueDate: `2026-11-${String(1 + rnd(28)).padStart(2, "0")}`,
        state,
        paidOn: "2026-11-25",
        // Paid from one of this month's entries, or from one of an earlier statement.
        bankEntryId: state === "noted" ? `e${rnd(400)}` : state === "from_bank" ? `old${k}` : null,
      });
    });
    const prepared = prepareDocuments(docs);
    let waiting = 0;
    let paidAlready = 0;
    for (let k = 0; k < 400; k++) {
      const d = docs[rnd(600)]!;
      const entry = out({
        id: `e${k}`,
        amount: rnd(3) ? d.totalGross : 1000 + rnd(30) * 100,
        currency: rnd(9) ? "CZK" : "EUR",
        day: `2026-11-${String(10 + rnd(20)).padStart(2, "0")}`,
        variableSymbol: [symbolOf(d.invoiceNumber), "", `000${symbolOf(d.invoiceNumber)}`, "12"][rnd(4)]!,
        message: ["", d.invoiceNumber, `uhrada ${d.invoiceNumber.replace(/\s/g, "")}, diky`, "najem 11/2026", d.invoiceNumber.replace(/^[A-Z]+\s?/, "")][rnd(5)]!,
        endToEndId: rnd(4) ? "NOTPROVIDED" : `/VS${symbolOf(d.invoiceNumber)}`,
        counterpartyName: ["", d.haulierName, "Pronajímatel a.s."][rnd(3)]!,
        counterpartyAccount: ["", d.bankAccount, "19-2000145399/0800"][rnd(3)]!,
      });
      const quick = matchOutgoing(entry, prepared);
      expect(quick).toEqual(matchOutgoing(entry, prepared, true));
      // Every document it says was paid from the bank already is one Trucking hands over by the entry's names.
      const names = namesIn([entry]);
      for (const paid of quick.fromBank) expect(lookedUp(names, paid.invoiceNumber)).toBe(true);
      if (quick.state === "waiting") waiting++;
      if (quick.state === "from_bank") paidAlready++;
    }
    // The month is not an empty one: both ways had something to find.
    expect(waiting).toBeGreaterThan(100);
    expect(paidAlready).toBeGreaterThan(0);
  });

  it("reads numbers and names as Czech payments write them", () => {
    expect(symbolOf("FV 2026/0123")).toBe("20260123");
    expect(symbolOf("2026-11-0000123456")).toBe("0000123456");
    expect(plainName("Dopravce Novák, spol. s r.o.")).toBe("dopravce novak");
    expect(plainName("s.r.o.")).toBe("");
  });
});
