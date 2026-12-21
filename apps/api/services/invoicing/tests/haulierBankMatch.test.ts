import { describe, expect, it } from "vitest";
import { matchOutgoing, namesIn, plainName, prepareDocuments, REASON_ACCOUNT, REASON_AMOUNT, REASON_CREDIT, REASON_NAME, REASON_NUMBER, symbolOf, TEXT_NUMBERS, textNumbers, type DocumentNames, type OutgoingEntry, type PayableDocument } from "../lib/haulierBankMatch";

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
 * haulierInvoice.repository paidFromBankNamed (its symbol without leading zeros, whatever the account).
 */
const lookedUp = (names: DocumentNames, d: Pick<PayableDocument, "invoiceNumber" | "bankAccount">) => names.symbols.includes(symbolOf(d.invoiceNumber).replace(/^0+/, ""));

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

  it("says a credit note is not settled yet also when the haulier's account or name points at it (S29-1563)", () => {
    const account = "19-2000145399/0800";
    const credit = doc({ id: "c", invoiceNumber: "DB 2026/0007", creditNote: true, totalGross: 1_000 });
    const reasons = (entry: OutgoingEntry) => match(entry, doc(), credit).candidates.find((c) => c.doc.id === "c")!.reasons;
    const byAccount = out({ amount: 11_100, message: "FV2026/0123", counterpartyAccount: account });
    expect([...match(byAccount, doc(), credit).suggested].sort()).toEqual(["a", "c"]);
    expect(reasons(byAccount)).toEqual([REASON_CREDIT, REASON_ACCOUNT]);
    expect(reasons(out({ amount: 11_100, message: "FV2026/0123", counterpartyName: doc().haulierName }))).toEqual([REASON_CREDIT, REASON_NAME]);
    // Named by the payment itself: its number says it.
    expect(reasons(out({ amount: 11_100, message: "FV2026/0123 DB2026/0007", counterpartyAccount: account }))).toEqual([REASON_NUMBER, REASON_ACCOUNT]);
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
    // Looked up on any account: the haulier may have been paid to another of its own (the matcher asks the payee).
    expect(names).toEqual({ symbols: ["20260400"] });
    const paidTo = (invoiceNumber: string, bankAccount = account) => ({ invoiceNumber, bankAccount });
    expect(lookedUp(names, paidTo("FV 2026/0400"))).toBe(true);
    expect(lookedUp(names, paidTo("FV 2026/0455"))).toBe(false);
    // By its number alone, or its symbol alone, the same; also paid to another account.
    expect(lookedUp(namesIn([{ ...e2, variableSymbol: "" }]), paidTo("FV 2026/0400"))).toBe(true);
    expect(lookedUp(namesIn([{ ...e2, message: "" }]), paidTo("FV 2026/0400"))).toBe(true);
    expect(lookedUp(names, paidTo("FV 2026/0400", "2222222222/0800"))).toBe(true);
    // Handed over, it is said; the haulier's other invoice of the same amount on the same account is not ticked.
    const a = doc({ id: "A", invoiceNumber: "FV 2026/0400", haulierName: "Alfa Trans", bankAccount: account, state: "from_bank", paidOn: "2026-11-05", bankEntryId: "E1", paidFrom: "Bank statement november.xml" });
    const b = doc({ id: "B", invoiceNumber: "FV 2026/0455", haulierName: "Alfa Trans", bankAccount: account, dueDate: "2026-12-10" });
    expect(match(e2, a, b)).toMatchObject({ state: "from_bank", suggested: [], fromBank: [{ id: "A" }] });
    // What it was before: without A, B was ticked.
    expect(match(e2, b)).toMatchObject({ state: "waiting", suggested: ["B"], fromBank: [] });
  });

  it("never says another haulier's invoice with the same digits was paid twice: only a payment to the same haulier pays it again (re-review 2 of system-29)", () => {
    // Haulier X's 2026/0400 was paid from the bank in March; in December we pay haulier Y's own FV 2026/0400 to Y's account.
    const x = doc({ id: "X", invoiceNumber: "2026/0400", haulierCustomerId: "hx", haulierName: "Xaver Trans", bankAccount: "19-2000145399/0800", state: "from_bank", paidOn: "2026-03-10", bankEntryId: "E-march", paidFrom: "Bank statement march.xml" });
    const y = doc({ id: "Y", invoiceNumber: "FV 2026/0400", haulierCustomerId: "hy", haulierName: "Ypsilon Cargo", bankAccount: "2000145399/0800", issueDate: "2026-11-25", dueDate: "2026-12-09", totalGross: 15_400 });
    const pay = out({ id: "E-dec", amount: 15_400, day: "2026-12-07", counterpartyAccount: "2000145399/0800", counterpartyName: "Ypsilon Cargo s.r.o.", variableSymbol: "20260400", message: "FV2026/0400" });
    expect(match(pay, x, y)).toMatchObject({ state: "waiting", suggested: ["Y"], fromBank: [] });
    expect(match(pay, x)).toMatchObject({ state: "none", fromBank: [] });
    // No account on the payment: the haulier's name decides.
    expect(match({ ...pay, counterpartyAccount: "" }, x).fromBank).toEqual([]);
    expect(match({ ...pay, counterpartyAccount: "", counterpartyName: "Xaver Trans" }, x)).toMatchObject({ state: "from_bank", fromBank: [{ id: "X" }] });
    // To X's own account it is X's second payment.
    expect(match({ ...pay, counterpartyAccount: "19-2000145399/0800", counterpartyName: "Xaver Trans" }, x)).toMatchObject({ state: "from_bank", fromBank: [{ id: "X" }] });
  });

  // Round 3 (scratch-rr2/twoAccounts.ts): Alfa's FV 2026/0400 was paid in May to its account 1; a second payment of it
  // goes to Alfa's account 2, where its FV 2026/0455 of the same amount waits. Only the account was compared.
  it("says a second payment to another account of the same haulier, and ticks none of its other invoices", () => {
    const [acc1, acc2] = ["19-2000145399/0800", "2000145399/0800"];
    const a = doc({ id: "A", invoiceNumber: "FV 2026/0400", haulierCustomerId: "alfa", haulierName: "Alfa Trans", bankAccount: acc1, state: "from_bank", paidOn: "2026-05-05", bankEntryId: "E-may", paidFrom: "Bank statement may.xml" });
    const b = doc({ id: "B", invoiceNumber: "FV 2026/0455", haulierCustomerId: "alfa", haulierName: "Alfa Trans", bankAccount: acc2, dueDate: "2026-12-10" });
    const pay = out({ id: "E-dec", day: "2026-12-03", counterpartyAccount: acc2, counterpartyName: "Alfa Trans s.r.o.", variableSymbol: "20260400", message: "uhrada FV2026/0400" });
    expect(match(pay, a, b)).toMatchObject({ state: "from_bank", suggested: [], fromBank: [{ id: "A" }] });
    // The bank wrote another name: the account is the haulier's all the same (its invoice B is paid to it).
    expect(match({ ...pay, counterpartyName: "ALFA-TRANS LOGISTIKA" }, a, b)).toMatchObject({ state: "from_bank", fromBank: [{ id: "A" }] });
    // Another haulier's account and name: not Alfa's invoice paid twice.
    const c = doc({ id: "C", invoiceNumber: "FV 2026/0455", haulierCustomerId: "beta", haulierName: "Beta Cargo", bankAccount: acc2, dueDate: "2026-12-10" });
    expect(match({ ...pay, counterpartyName: "Beta Cargo" }, a, c)).toMatchObject({ state: "waiting", fromBank: [] });
  });

  // Round 3 re-check (scratch-rr2/sharedAccount.ts): an account two hauliers are paid to (a factoring company's, or two
  // companies of one owner) is neither haulier's own, so it does not make the payment the other haulier's.
  it("does not take an account two hauliers are paid to for either haulier's own", () => {
    const [accX, accShared] = ["19-2000145399/0800", "2000145399/0800"];
    // X's 2026/0400 was paid in March to X's own account; X's 2026/0612 is paid to the shared account, as Y's invoices are.
    const xOld = doc({ id: "X-A", invoiceNumber: "2026/0400", haulierCustomerId: "hx", haulierName: "Xaver Trans", bankAccount: accX, state: "from_bank", paidOn: "2026-03-10", bankEntryId: "E-march", paidFrom: "Bank statement march.xml" });
    const xOther = doc({ id: "X-C", invoiceNumber: "2026/0612", haulierCustomerId: "hx", haulierName: "Xaver Trans", bankAccount: accShared, issueDate: "2026-11-20", dueDate: "2026-12-20", totalGross: 7000 });
    const y = doc({ id: "Y", invoiceNumber: "FV 2026/0400", haulierCustomerId: "hy", haulierName: "Ypsilon Cargo", bankAccount: accShared, issueDate: "2026-11-25", dueDate: "2026-12-09", totalGross: 15_400 });
    // December: Y's own FV 2026/0400 paid to the shared account, under the factoring company's name.
    const pay = out({ id: "E-dec", amount: 15_400, day: "2026-12-07", counterpartyAccount: accShared, counterpartyName: "Factoring a.s.", variableSymbol: "20260400", message: "FV2026/0400" });
    expect(match(pay, xOld, y, xOther)).toMatchObject({ state: "waiting", suggested: ["Y"], fromBank: [] });
    // An account only X is paid to stays X's own: the same payment there is X's invoice paid again.
    expect(match(pay, xOld, xOther)).toMatchObject({ state: "from_bank", fromBank: [{ id: "X-A" }] });
  });

  it("asks Trucking by what the payments name, bounded by the payments, not by the length of their texts (re-review 2 of system-29)", () => {
    expect(textNumbers(["uhrada FV2026/0400, diky"])).toEqual(["20260400"]);
    // A number written apart is read from the text without its spaces.
    expect(textNumbers(["uhrada FV 2026 0400"])).toContain("20260400");
    // At most TEXT_NUMBERS, in the order written, as symbols (the last ten digits, no leading zeros).
    const long = `Uhrada faktury FV2026/0400 ${Array.from({ length: 200 }, (_, k) => `obj ${100000 + k}`).join(" ")}`;
    expect(textNumbers([long])).toHaveLength(TEXT_NUMBERS);
    expect(textNumbers([long])[0]).toBe("20260400");
    expect(textNumbers(["DB-000077 2026-11-0000123456"])).toEqual(["77", "123456"]);
    // 10,000 payments of long messages: the request stays far under the 2 MiB an internal call takes.
    const entries = Array.from({ length: 10_000 }, (_, k) => ({
      variableSymbol: String(20260000 + k),
      message: `Uhrada faktury FV${2026}/${String(k).padStart(4, "0")} dopravne 12.11.2026 SPZ 1AB2345 obj ${12345678 + k} ${"x".repeat(900)}`,
      endToEndId: `/VS${20260000 + k}/SS/KS0308`,
      counterpartyAccount: k % 2 ? "19-2000145399/0800" : "",
    }));
    const names = namesIn(entries);
    expect(names.symbols.length).toBeLessThanOrEqual(10_000 * (1 + TEXT_NUMBERS));
    expect(Buffer.byteLength(JSON.stringify({ names }))).toBeLessThan(1.5 * 1024 * 1024);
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
      for (const paid of quick.fromBank) expect(lookedUp(names, paid)).toBe(true);
      if (quick.state === "waiting") waiting++;
      if (quick.state === "from_bank") paidAlready++;
    }
    // The month is not an empty one: both ways had something to find.
    expect(waiting).toBeGreaterThan(100);
    expect(paidAlready).toBeGreaterThan(0);
  });

  it("answers the same for a haulier with far more invoices than are listed, and quickly (S29-1534)", () => {
    let seed = 11;
    const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    const states = ["to_pay", "to_pay", "to_pay", "to_pay", "not_approved", "by_hand", "from_bank"] as const;
    // Two hauliers on one account (a factoring company's) and one name; few amounts, so each is repeated many times.
    const many = (n: number) =>
      Array.from({ length: n }, (_, k) =>
        doc({
          id: `d${k}`,
          invoiceNumber: `FV2026${String(k).padStart(5, "0")}`,
          haulierCustomerId: `h${k % 9 ? 1 : 2}`,
          haulierName: k % 5 ? "Velký Dopravce s.r.o." : "Jiný Dopravce a.s.",
          bankAccount: k % 4 ? "1000001/0800" : "",
          creditNote: k % 10 === 3,
          totalGross: 1000 + rnd(12) * 100,
          currency: k % 13 ? "CZK" : "EUR",
          issueDate: `2026-11-${String(1 + rnd(28)).padStart(2, "0")}`,
          dueDate: k % 17 ? `2026-12-${String(1 + rnd(28)).padStart(2, "0")}` : null,
          state: states[rnd(7)]!,
          paidOn: "2026-11-25",
          bankEntryId: null,
        }),
      );
    const pay = (k: number, docs: readonly PayableDocument[]) => {
      const d = docs[rnd(docs.length)]!;
      return out({
        id: `e${k}`,
        amount: rnd(4) ? d.totalGross : 777,
        currency: rnd(9) ? "CZK" : "EUR",
        day: rnd(12) ? `2026-11-${String(1 + rnd(28)).padStart(2, "0")}` : null,
        variableSymbol: rnd(3) ? "" : symbolOf(d.invoiceNumber),
        message: rnd(3) ? "doprava" : `uhrada ${d.invoiceNumber}`,
        endToEndId: "NOTPROVIDED",
        counterpartyName: ["", "Velký Dopravce, s.r.o.", "Jiný Dopravce a.s."][rnd(3)]!,
        counterpartyAccount: rnd(3) ? "1000001/0800" : "",
      });
    };
    const docs = many(1500);
    const prepared = prepareDocuments(docs);
    let full = 0;
    for (let k = 0; k < 300; k++) {
      const entry = pay(k, docs);
      const quick = matchOutgoing(entry, prepared);
      expect(quick).toEqual(matchOutgoing(entry, prepared, true));
      if (quick.candidates.length === 100) full++;
    }
    expect(full).toBeGreaterThan(50);

    // 5,000 payments against 5,100 invoices took over two minutes; the bound is wide for a slow machine.
    const lots = many(5100);
    const entries = Array.from({ length: 5000 }, (_, k) => pay(k, lots));
    const started = performance.now();
    const ready = prepareDocuments(lots);
    for (const e of entries) matchOutgoing(e, ready);
    const took = performance.now() - started;
    expect(took).toBeLessThan(10_000);
  }, 60_000);

  it("reads numbers and names as Czech payments write them", () => {
    expect(symbolOf("FV 2026/0123")).toBe("20260123");
    expect(symbolOf("2026-11-0000123456")).toBe("0000123456");
    expect(plainName("Dopravce Novák, spol. s r.o.")).toBe("dopravce novak");
    expect(plainName("s.r.o.")).toBe("");
  });
});
