import { describe, expect, it } from "vitest";
import {
  allocationProblem,
  bankReferenceOf,
  decidableProblem,
  ignoreProblem,
  invoiceNumberIn,
  matchEntry,
  notedByHand,
  prepareHandPayments,
  prepareInvoices,
  entryAllocationState,
  returnedPaymentsOf,
  sameSymbol,
  storedCandidate,
  waitingPaymentsOf,
  waitingPaymentText,
  type NotedPayment,
  type OpenBankEntry,
  type OpenInvoice,
  type WaitingInvoice,
} from "../lib/bankMatch";

// Which invoices a bank entry may pay (the bank statement import): a proposal only, never a payment.

const inv = (over: Partial<OpenInvoice> = {}): OpenInvoice => ({
  invoiceId: "i-31a",
  number: "INV2026CZ00000031-001",
  customer: "Gama Elektro a.s.",
  jobNumber: "CZ00000031",
  leftToPay: 1210,
  currency: "CZK",
  dueDate: "2026-11-30",
  version: 2,
  ...over,
});

const entry = (over: Partial<Parameters<typeof matchEntry>[0]> = {}) => ({
  credit: true,
  amount: 1210,
  currency: "CZK",
  variableSymbol: "",
  endToEndId: "",
  message: "",
  ...over,
});

describe("sameSymbol", () => {
  it("compares as numbers: banks drop leading zeros", () => {
    expect(sameSymbol("31", "00000031")).toBe(true);
    expect(sameSymbol("0000000031", "00000031")).toBe(true);
    expect(sameSymbol("310", "00000031")).toBe(false);
    expect(sameSymbol("0", "0000")).toBe(false);
    expect(sameSymbol("", "31")).toBe(false);
    expect(sameSymbol("31a", "31")).toBe(false);
  });
});

describe("invoiceNumberIn", () => {
  const n = "INV2026CZ00000028-001";
  it("finds it whatever the case, spaces or dashes, also without the INV prefix", () => {
    expect(invoiceNumberIn(n, ["Invoice INV2026CZ00000028-001"])).toBe(true);
    expect(invoiceNumberIn(n, ["inv 2026cz00000028 001, thanks"])).toBe(true);
    expect(invoiceNumberIn(n, ["faktura č.2026CZ00000028-001"])).toBe(true);
    expect(invoiceNumberIn(n, ["2026CZ00000028-001"])).toBe(true);
  });
  it("never inside a longer number, never a credit note's number", () => {
    expect(invoiceNumberIn(n, ["INV2026CZ00000028-0012"])).toBe(false);
    expect(invoiceNumberIn(n, ["CN2026CZ00000028-001"])).toBe(false);
    expect(invoiceNumberIn(n, ["INV2026CZ00000028-002"])).toBe(false);
    expect(invoiceNumberIn(n, [""])).toBe(false);
  });
});

describe("matchEntry", () => {
  it("money out is not incoming, with no candidates", () => {
    expect(matchEntry(entry({ credit: false, variableSymbol: "31" }), [inv()])).toEqual({ status: "not_incoming", candidates: [] });
  });

  it("no symbol and no number in the message: no match", () => {
    expect(matchEntry(entry({ message: "thanks" }), [inv()])).toEqual({ status: "no_match", candidates: [] });
  });

  it("the variable symbol names every owed invoice of the job, in the entry's currency only", () => {
    const r = matchEntry(entry({ variableSymbol: "0000000031", amount: 500 }), [
      inv(),
      inv({ invoiceId: "i-31b", number: "INV2026CZ00000031-002", leftToPay: 800, dueDate: "2026-11-20" }),
      inv({ invoiceId: "i-31eur", number: "INV2026CZ00000031-003", currency: "EUR" }),
      inv({ invoiceId: "i-31paid", number: "INV2026CZ00000031-004", leftToPay: 0 }),
      inv({ invoiceId: "i-32", number: "INV2026CZ00000032-001", jobNumber: "CZ00000032" }),
    ]);
    expect(r.status).toBe("proposed");
    // Same score: the one due first first.
    expect(r.candidates.map((c) => c.invoiceId)).toEqual(["i-31b", "i-31a"]);
    expect(r.candidates[0]).toMatchObject({ reasons: ["Variable symbol 31"], score: 1, version: 2, dueDate: "2026-11-20" });
  });

  it("ranks the invoice number in the message above an exact amount above the symbol alone", () => {
    const r = matchEntry(entry({ variableSymbol: "31", amount: 800, message: "INV2026CZ00000031-001" }), [
      inv({ invoiceId: "exact", number: "INV2026CZ00000031-002", leftToPay: 800 }),
      inv({ invoiceId: "named" }),
      inv({ invoiceId: "symbol", number: "INV2026CZ00000031-003", leftToPay: 50 }),
    ]);
    expect(r.candidates.map((c) => [c.invoiceId, c.score])).toEqual([
      ["named", 5],
      ["exact", 3],
      ["symbol", 1],
    ]);
    expect(r.candidates[0]!.reasons).toEqual(["Invoice number in the payment", "Variable symbol 31"]);
  });

  it("the invoice number in the end-to-end id counts too, without any symbol (a EUR payment from abroad)", () => {
    const r = matchEntry(entry({ currency: "EUR", amount: 520.3, endToEndId: "INV2026CZ00000028-001" }), [inv({ number: "INV2026CZ00000028-001", jobNumber: "CZ00000028", currency: "EUR", leftToPay: 520.3 })]);
    expect(r.candidates[0]).toMatchObject({ score: 6, reasons: ["Invoice number in the payment", "Exact amount left to pay"] });
  });

  it("stores the candidate without the version and due day", () => {
    const [c] = matchEntry(entry({ variableSymbol: "31" }), [inv()]).candidates;
    expect(storedCandidate(c!)).toEqual({ invoiceId: "i-31a", number: "INV2026CZ00000031-001", customer: "Gama Elektro a.s.", jobNumber: "CZ00000031", leftToPay: 1210, currency: "CZK", reasons: ["Exact amount left to pay", "Variable symbol 31"], score: 3 });
  });
});

describe("allocationProblem", () => {
  const invoices = new Map([
    ["a", { number: "INV-A", leftToPay: 1000, currency: "CZK", owed: true }],
    ["b", { number: "INV-B", leftToPay: 500, currency: "CZK", owed: true }],
    ["e", { number: "INV-E", leftToPay: 500, currency: "EUR", owed: true }],
    ["p", { number: "INV-P", leftToPay: 0, currency: "CZK", owed: false }],
  ]);
  const e = { amount: 1500, currency: "CZK" };

  it("one payment over two invoices, up to the entry's amount (less is fine)", () => {
    expect(allocationProblem(e, [{ invoiceId: "a", amount: 1000 }, { invoiceId: "b", amount: 500 }], invoices)).toBeNull();
    expect(allocationProblem(e, [{ invoiceId: "a", amount: 999.99 }], invoices)).toBeNull();
  });

  it("refuses what would note money that did not come or is not owed", () => {
    expect(allocationProblem(e, [], invoices)).toBe("Choose at least one invoice this payment pays");
    expect(allocationProblem({ amount: 1200, currency: "CZK" }, [{ invoiceId: "a", amount: 1000 }, { invoiceId: "b", amount: 200.01 }], invoices)).toBe("Together more than the payment (1,200.00 CZK)");
    expect(allocationProblem(e, [{ invoiceId: "b", amount: 500.01 }], invoices)).toBe("More than is left to pay on INV-B (500.00 CZK)");
    expect(allocationProblem(e, [{ invoiceId: "e", amount: 10 }], invoices)).toBe("INV-E is in EUR, the payment in CZK");
    expect(allocationProblem(e, [{ invoiceId: "p", amount: 10 }], invoices)).toBe("INV-P is not owed any more: open the statement again");
    expect(allocationProblem(e, [{ invoiceId: "x", amount: 10 }], invoices)).toBe("An invoice chosen is not owed any more: open the statement again");
    expect(allocationProblem(e, [{ invoiceId: "a", amount: 10 }, { invoiceId: "a", amount: 20 }], invoices)).toBe("An invoice is chosen twice: give it one amount");
    expect(allocationProblem(e, [{ invoiceId: "a", amount: 0 }], invoices)).toBe("Each amount must be above 0");
    expect(allocationProblem(e, [{ invoiceId: "a", amount: 10.005 }], invoices)).toBe("An amount has at most 2 decimals");
    expect(allocationProblem(e, Array.from({ length: 101 }, (_, i) => ({ invoiceId: `x${i}`, amount: 1 })), invoices)).toBe("At most 100 invoices in one payment");
  });

  it("adds in cents (0.1 + 0.2 is not above 0.30)", () => {
    const small = new Map([
      ["a", { number: "A", leftToPay: 1, currency: "CZK", owed: true }],
      ["b", { number: "B", leftToPay: 1, currency: "CZK", owed: true }],
    ]);
    expect(allocationProblem({ amount: 0.3, currency: "CZK" }, [{ invoiceId: "a", amount: 0.1 }, { invoiceId: "b", amount: 0.2 }], small)).toBeNull();
  });
});

describe("decidableProblem and ignoreProblem", () => {
  it("only an open entry is decided, once", () => {
    expect(decidableProblem({ status: "proposed", decidedBy: "", decidedOn: null })).toBeNull();
    expect(decidableProblem({ status: "no_match", decidedBy: "", decidedOn: null })).toBeNull();
    expect(decidableProblem({ status: "confirmed", decidedBy: "jana@cto.cz", decidedOn: "18.11.2026" })).toBe("This entry was confirmed already by jana@cto.cz on 18.11.2026");
    expect(decidableProblem({ status: "ignored", decidedBy: "jana@cto.cz", decidedOn: null })).toBe("This entry was set aside already by jana@cto.cz");
    expect(decidableProblem({ status: "not_incoming", decidedBy: "", decidedOn: null })).toMatch(/money out/);
  });
  it("a reason of at least 3 characters", () => {
    expect(ignoreProblem(" ab ")).toBe("Say why this entry is set aside");
    expect(ignoreProblem("Loan from the owner")).toBeNull();
  });
});

describe("waitingPaymentsOf (mock test council X5)", () => {
  const open = (over: Partial<OpenBankEntry> = {}): OpenBankEntry => ({ ...entry({ variableSymbol: "31" }), statementId: "st-1", fileName: "vypis-1.xml", bookingDate: "2026-11-17", ...over });
  const owed = (over: Partial<WaitingInvoice> = {}): WaitingInvoice => ({ ...inv(), issueDate: "2026-11-02", ...over });
  const TODAY = "2026-11-19";

  it("names each owed invoice an undecided incoming entry may pay, with the oldest booked entry first", () => {
    const out = waitingPaymentsOf(
      [open({ statementId: "st-2", fileName: "vypis-2.xml", bookingDate: "2026-11-18" }), open(), open({ variableSymbol: "99", bookingDate: "2026-11-01" })],
      [owed(), owed({ invoiceId: "i-99", jobNumber: "CZ00000099", number: "INV2026CZ00000099-001", currency: "EUR" })],
      TODAY,
    );
    expect([...out.entries()]).toEqual([["i-31a", { statementId: "st-1", fileName: "vypis-1.xml", bookingDate: "2026-11-17", amount: 1210, currency: "CZK" }]]);
  });

  it("never names an invoice for money out, another currency, or with nothing left to pay", () => {
    expect(waitingPaymentsOf([open({ credit: false })], [owed()], TODAY).size).toBe(0);
    expect(waitingPaymentsOf([open({ currency: "EUR" })], [owed()], TODAY).size).toBe(0);
    expect(waitingPaymentsOf([open()], [owed({ leftToPay: 0 })], TODAY).size).toBe(0);
    expect(waitingPaymentsOf([open()], [], TODAY).size).toBe(0);
  });

  it("never holds a job's later invoice with an entry booked before that invoice was issued (the symbol is the job's)", () => {
    // Booked 17.11. for the job's first invoice; the second one, issued 18.11., is not what it paid.
    const later = owed({ invoiceId: "i-31b", number: "INV2026CZ00000031-002", issueDate: "2026-11-18" });
    expect([...waitingPaymentsOf([open()], [later], TODAY).keys()]).toEqual([]);
    // Booked on the issue day, it may be.
    expect([...waitingPaymentsOf([open({ bookingDate: "2026-11-18" })], [later], TODAY).keys()]).toEqual(["i-31b"]);
    // An invoice of no known issue day is held as before.
    expect([...waitingPaymentsOf([open()], [owed({ issueDate: null })], TODAY).keys()]).toEqual(["i-31a"]);
  });

  it("holds nothing with an entry booked more than 30 days ago - nor one with no booking day read that long ago", () => {
    const old = owed({ issueDate: "2026-09-01" });
    expect(waitingPaymentsOf([open({ bookingDate: "2026-10-20" })], [old], TODAY).size).toBe(1);
    expect(waitingPaymentsOf([open({ bookingDate: "2026-10-19" })], [old], TODAY).size).toBe(0);
    expect(waitingPaymentsOf([open({ bookingDate: null, readOn: "2026-10-01" })], [old], TODAY).size).toBe(0);
    expect(waitingPaymentsOf([open({ bookingDate: null, readOn: "2026-11-10" })], [old], TODAY).size).toBe(1);
    // With no booking day its value day is its day, as a confirm notes it: one valued before the invoice was issued
    // does not pay it, read after or not.
    const later = owed({ issueDate: "2026-11-10" });
    expect(waitingPaymentsOf([open({ bookingDate: null, valueDate: "2026-11-05", readOn: "2026-11-15" })], [later], TODAY).size).toBe(0);
    expect(waitingPaymentsOf([open({ bookingDate: null, valueDate: "2026-11-12", readOn: "2026-11-15" })], [later], TODAY).size).toBe(1);
    // A later, recent entry still holds it.
    expect(waitingPaymentsOf([open({ bookingDate: "2026-10-01" }), open({ statementId: "st-2", bookingDate: "2026-11-17" })], [old], TODAY).get("i-31a")?.statementId).toBe("st-2");
  });

  it("says it in the drawer's words", () => {
    expect(waitingPaymentText({ statementId: "st-1", fileName: "vypis-1.xml", bookingDate: "2026-11-17", amount: 1210, currency: "CZK" })).toBe(
      "A payment that may be for this invoice is waiting on bank statement vypis-1.xml (booked 17.11.2026, 1,210.00 CZK): a manager confirms it there",
    );
    expect(waitingPaymentText({ statementId: "st-1", fileName: "", bookingDate: null, amount: 5, currency: "EUR" })).toBe(
      "A payment that may be for this invoice is waiting on bank statement (no name) (5.00 EUR): a manager confirms it there",
    );
  });
});

describe("prepareInvoices (Finance mock test N1)", () => {
  it("finds exactly what looking at every invoice finds", () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) % n;
    const invoices = Array.from({ length: 300 }, (_, i) =>
      inv({ invoiceId: `i-${i}`, number: `INV2026CZ${String(rnd(90)).padStart(8, "0")}-00${1 + rnd(3)}`, jobNumber: `CZ${String(rnd(90)).padStart(8, "0")}`, leftToPay: rnd(4) * 100, currency: rnd(5) ? "CZK" : "EUR", dueDate: `2026-11-${10 + rnd(20)}` }),
    );
    const ready = prepareInvoices(invoices);
    for (let i = 0; i < 400; i++) {
      const n = String(rnd(95)).padStart(8, "0");
      const e = entry({
        amount: rnd(5) * 100,
        currency: rnd(6) ? "CZK" : "EUR",
        variableSymbol: rnd(2) ? String(Number(n)) : "",
        message: rnd(2) ? `platba 2026CZ${String(rnd(95)).padStart(8, "0")}-00${1 + rnd(3)} dekujeme` : "",
        endToEndId: rnd(3) ? "" : `inv 2026 cz ${n} 001`,
      });
      expect(matchEntry(e, ready)).toEqual(matchEntry(e, invoices));
    }
  });

  it("a year's statement against thousands of invoices takes a moment", () => {
    const invoices = Array.from({ length: 5000 }, (_, i) => inv({ invoiceId: `i-${i}`, number: `INV2026CZ${String(i).padStart(8, "0")}-001`, jobNumber: `CZ${String(i).padStart(8, "0")}` }));
    const ready = prepareInvoices(invoices);
    const from = performance.now();
    for (let i = 0; i < 10_000; i++) matchEntry(entry({ variableSymbol: String(i), message: `Faktura 2026CZ${String(i).padStart(8, "0")}-001 prevod na ucet dodavatele za dopravu` }), ready);
    expect(performance.now() - from).toBeLessThan(5000);
  });
});

describe("matchEntry: an entry of nothing (216)", () => {
  it("is nothing to decide", () => {
    expect(matchEntry(entry({ amount: 0, variableSymbol: "31" }), [inv()])).toEqual({ status: "not_incoming", candidates: [] });
  });
});

describe("bankReferenceOf (214)", () => {
  it("is the bank's own reference, never the account, a hash or a repeat's number", () => {
    expect(bankReferenceOf("CZ65|20261117-1")).toBe("20261117-1");
    expect(bankReferenceOf("CZ65|20261117-1#2")).toBe("20261117-1");
    expect(bankReferenceOf("CZ65|tx:T-9")).toBe("T-9");
    expect(bankReferenceOf("CZ65|BATCH|3")).toBe("BATCH / 3");
    expect(bankReferenceOf("CZ65|h:0f0f")).toBe("");
  });
});

describe("payments noted already (226, 313, 222)", () => {
  const paid = (over: Partial<NotedPayment> = {}): NotedPayment => ({ id: "p1", invoiceId: "i-31a", number: "INV2026CZ00000031-001", jobNumber: "CZ00000031", amount: 1210, currency: "CZK", paidOn: "2026-11-16", by: "", idempotencyKey: null, takenBack: null, reversedOn: null, ...over });
  const found = (payments: NotedPayment[], over: Parameters<typeof entry>[0] = {}, amount = 1210) => notedByHand(entry({ day: "2026-11-17", variableSymbol: "31", ...over }), amount, prepareHandPayments(payments)).map((p) => p.id);

  it("one of the same amount, near the day, on an invoice the entry names", () => {
    expect(found([paid()])).toEqual(["p1"]);
    expect(found([paid()], { variableSymbol: "" })).toEqual([]);
    expect(found([paid({ paidOn: "2026-11-06" })])).toEqual([]);
    expect(found([paid({ currency: "EUR" })])).toEqual([]);
    expect(found([paid({ takenBack: "reversed" })])).toEqual([]);
  });

  it("one payment noted over several invoices at once counts together", () => {
    const batch = [paid({ amount: 1000, idempotencyKey: "batch:b1:i-31a" }), paid({ id: "p2", invoiceId: "i-32", jobNumber: "CZ00000032", number: "INV2026CZ00000032-001", amount: 210, idempotencyKey: "batch:b1:i-32" })];
    expect(found(batch)).toEqual(["p1", "p2"]);
  });

  it("a payment that came back: the named one, done once taken back as reversed about that day", () => {
    const back = { id: "r1", amount: 1210, currency: "CZK", variableSymbol: "31", endToEndId: "", message: "", day: "2026-11-20" };
    const other = paid({ id: "p9", jobNumber: "CZ00000099", number: "INV2026CZ00000099-001" });
    const of = (e: typeof back, payments: NotedPayment[]) => returnedPaymentsOf([e], payments).get(e.id)!;
    expect(of(back, [paid(), other])).toEqual({ payments: [paid()], done: false });
    expect(of(back, [paid({ takenBack: "reversed", reversedOn: "2026-11-20" }), other]).done).toBe(true);
    expect(of(back, [paid({ takenBack: "reversed", reversedOn: "2026-11-10" })]).done).toBe(false);
    // Naming nothing, one of two of the amount taken back says nothing sure.
    expect(of({ ...back, variableSymbol: "" }, [paid({ takenBack: "reversed", reversedOn: "2026-11-20" }), other]).done).toBe(false);
  });
});

describe("a payment that came back twice (222)", () => {
  const paid = (over: Partial<NotedPayment> = {}): NotedPayment => ({ id: "p1", invoiceId: "i-31a", number: "INV2026CZ00000031-001", jobNumber: "CZ00000031", amount: 1210, currency: "CZK", paidOn: "2026-11-16", by: "", idempotencyKey: null, takenBack: null, reversedOn: null, ...over });
  const back = (id: string, day: string) => ({ id, day, amount: 1210, currency: "CZK", variableSymbol: "31", endToEndId: "", message: "" });
  const first = paid({ takenBack: "reversed", reversedOn: "2026-11-20" });
  const done = (payments: NotedPayment[]) => {
    const out = returnedPaymentsOf([back("r2", "2026-11-22"), back("r1", "2026-11-20")], payments);
    return [out.get("r1")!.done, out.get("r2")!.done];
  };
  it("one take-back settles one return: the second waits until its own payment is taken back", () => {
    expect(done([first, paid({ id: "p2", paidOn: "2026-11-21" })])).toEqual([true, false]);
    expect(done([first, paid({ id: "p2", paidOn: "2026-11-21", takenBack: "reversed", reversedOn: "2026-11-22" })])).toEqual([true, true]);
  });
});

describe("what waits on an entry decided before (219, 221, 227)", () => {
  const line = (amount: number, paymentId: string) => ({ invoiceId: "i-1", number: "INV-1", amount, paymentId });
  const aside = { status: "ignored" as const, amount: 13000, allocations: [line(12100, "p")], decidedAt: new Date("2026-11-20T10:00:00Z") };
  const at = (iso: string) => ({ takenBackAt: new Map([["p", new Date(iso)]]) });

  it("its rest set aside, then its payment taken back by mistake: it waits again, only for what was taken back", () => {
    expect(entryAllocationState(aside, new Set(["p"]), new Set(), at("2026-11-21T10:00:00Z"))).toMatchObject({ reopened: true, free: 12100, nextRound: 2 });
  });
  it("its rest set aside, its payment taken back by mistake and confirmed again: the rest stays set aside", () => {
    const noted = (again: number) => ({ ...aside, allocations: [line(12100, "p"), { ...line(again, "p2"), round: 2 }] });
    const now = (over: { p2TakenBack?: string } = {}) => ({
      takenBackAt: new Map([["p", new Date("2026-11-21T10:00:00Z")], ...(over.p2TakenBack ? [["p2", new Date(over.p2TakenBack)] as const] : [])]),
      notedAt: new Map([["p", new Date("2026-11-19T10:00:00Z")], ["p2", new Date("2026-11-22T10:00:00Z")]]),
    });
    // 13,000: 12,100 on INV-1, 900 set aside; the 12,100 taken back by mistake and confirmed again.
    expect(entryAllocationState(noted(12100), new Set(["p"]), new Set(), now())).toMatchObject({ live: 12100, free: 0, reopened: false });
    // Confirmed again for less: what is left of the 12,100 waits, the 900 does not.
    expect(entryAllocationState(noted(12000), new Set(["p"]), new Set(), now())).toMatchObject({ free: 100, reopened: true, nextRound: 3 });
    // The second confirmation taken back by mistake too: the 12,100 waits again, still not the 900.
    expect(entryAllocationState(noted(12100), new Set(["p", "p2"]), new Set(), now({ p2TakenBack: "2026-11-23T10:00:00Z" }))).toMatchObject({ free: 12100, reopened: true });
  });
  it("its latest confirmation stands only while none of it is taken back, and - set aside - it came after that", () => {
    const noted = (iso: string) => ({ notedAt: new Map([["p", new Date(iso)]]) });
    const again = { ...aside, allocations: [line(12100, "p"), { ...line(12100, "p2"), round: 2 }] };
    const since = { notedAt: new Map([["p", new Date("2026-11-19T10:00:00Z")], ["p2", new Date("2026-11-22T10:00:00Z")]]) };
    // Taken back by mistake before the set-aside: the set-aside decided the entry, not that round.
    expect(entryAllocationState(aside, new Set(["p"]), new Set(), { ...at("2026-11-19T10:00:00Z"), ...noted("2026-11-18T10:00:00Z") }).lastRoundStands).toBe(false);
    // Noted before the set-aside and standing: the set-aside came after it.
    expect(entryAllocationState(aside, new Set(), new Set(), noted("2026-11-18T10:00:00Z")).lastRoundStands).toBe(false);
    // Confirmed again since the set-aside: that round stands, until it is taken back.
    expect(entryAllocationState(again, new Set(["p"]), new Set(), since).lastRoundStands).toBe(true);
    expect(entryAllocationState(again, new Set(["p", "p2"]), new Set(), since).lastRoundStands).toBe(false);
    // Confirmed: its round stands while none of it is taken back.
    expect(entryAllocationState({ ...aside, status: "confirmed" }, new Set()).lastRoundStands).toBe(true);
    expect(entryAllocationState({ ...aside, allocations: [] }, new Set()).lastRoundStands).toBe(false);
  });

  it("taken back before it was set aside, reversed, or still paid: it stays set aside", () => {
    expect(entryAllocationState(aside, new Set(["p"]), new Set(), at("2026-11-19T10:00:00Z")).reopened).toBe(false);
    expect(entryAllocationState(aside, new Set(["p"]), new Set(["p"]), at("2026-11-21T10:00:00Z")).reopened).toBe(false);
    expect(entryAllocationState(aside, new Set()).reopened).toBe(false);
  });
  it("a part refund went back whatever becomes of the rest", () => {
    const entry = { status: "confirmed" as const, amount: 12100, allocations: [line(12100, "p")] };
    const amounts = new Map([["p", 10000]]);
    // Refunded in part, the rest still paid: nothing is free.
    expect(entryAllocationState(entry, new Set(), new Set(), { amounts })).toMatchObject({ live: 10000, free: 0, reopened: false, overpaid: false });
    expect(entryAllocationState(entry, new Set(["p"]), new Set(), { amounts })).toMatchObject({ live: 0, free: 10000, reopened: true });
    expect(entryAllocationState(entry, new Set(["p"]), new Set(["p"]), { amounts })).toMatchObject({ free: 0, reopened: false });
  });
});

describe("allocationProblem: the days (215, 217)", () => {
  const known = new Map([["i-1", { number: "INV-1", leftToPay: 5000, currency: "CZK", owed: true, payableFrom: "2026-11-20" }]]);
  const e = { amount: 1000, currency: "CZK", today: "2026-11-25" };
  it("booked after today or before the invoice could be paid is refused with what to do", () => {
    expect(allocationProblem({ ...e, day: "2026-11-26" }, [{ invoiceId: "i-1", amount: 10 }], known)).toBe("The bank booked this on 26.11.2026, after today: confirm it on that day");
    expect(allocationProblem({ ...e, day: "2026-11-19" }, [{ invoiceId: "i-1", amount: 10 }], known)).toMatch(/^This was booked on 19\.11\.2026, before INV-1 could be paid \(20\.11\.2026\)/);
    expect(allocationProblem({ ...e, day: "2026-11-20" }, [{ invoiceId: "i-1", amount: 10 }], known)).toBeNull();
  });
});
