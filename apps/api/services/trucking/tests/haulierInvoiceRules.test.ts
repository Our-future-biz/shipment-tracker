import { describe, expect, it, vi } from "vitest";

// Haulier invoice rules: exact match only, the VAT bank-account block, the estimate-like split of
// the real cost, and the checks of an invoice as entered.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import {
  bankAccountCheck,
  claimedBackOnLine,
  claimPayReasons,
  cleanInvoiceInput,
  cleanReason,
  creditLine,
  enteredOrderTimes,
  invoiceBlockReasons,
  invoiceNumberKey,
  matchInvoice,
  podHolds,
  isPodHold,
  POD_CHANGED,
  samePodHolds,
  withPodHoldsNow,
  podPayReasons,
  splitLike,
  type PodProof,
  type VatProfile,
} from "../lib/haulierInvoiceRules";
import { realCosts, type RealTarget } from "../lib/haulierInvoiceReal";
import type { PriceSnapshot } from "../interfaces/interfaces";

const ACCOUNT = "19-2000145399/0800";
const ok: VatProfile = { vatUnreliable: false, bankAccountPublished: true, bankAccounts: [ACCOUNT], blocked: false, blockReason: "", vatCheckedAt: "2026-10-01" };

// Test Council S6-01: the POD and the delivery exceptions are looked at again when the invoice is shown, approved and paid.
describe("the proof of delivery after the invoice was saved", () => {
  const at = new Date("2026-11-20T10:00:00Z");
  const proof = (over: Partial<PodProof> = {}): PodProof => ({ ref: "TCZ1", podReceivedAt: at, podCheckedAt: at, openExceptions: 0, ...over });
  const NO_POD = "TCZ1: no POD is in yet: a manager must approve the payment";
  const UNCHECKED = "TCZ1: our team has not checked the POD yet: a manager must approve the payment";
  const EXCEPTION = "TCZ1: a delivery exception is open: a manager must approve the payment";

  // Review 3 R3A-1: the saved POD holds are replaced by today's, never added to.
  it("reads an invoice's POD holds from today, whatever it was saved with", () => {
    const voided = [proof({ podReceivedAt: null, podCheckedAt: null, openExceptions: 1 })];
    const OTHER = "Above 50,000 CZK: a second person must approve the payment";
    expect(podHolds(voided)).toEqual([NO_POD, EXCEPTION]);
    expect(withPodHoldsNow([OTHER], voided)).toEqual([OTHER, NO_POD, EXCEPTION]);
    // Saved with "no POD yet"; the POD came in and was checked since: no longer said.
    expect(withPodHoldsNow([NO_POD, OTHER], [proof()])).toEqual([OTHER]);
    expect(withPodHoldsNow([UNCHECKED, OTHER], voided)).toEqual([OTHER, NO_POD, EXCEPTION]);
    expect([NO_POD, UNCHECKED, EXCEPTION, OTHER].map(isPodHold)).toEqual([true, true, true, false]);
  });

  it("knows when the POD holds a manager was shown are not today's", () => {
    expect(samePodHolds(["x", NO_POD], [NO_POD, "y"])).toBe(true);
    expect(samePodHolds([NO_POD, EXCEPTION], [EXCEPTION, NO_POD])).toBe(true);
    expect(samePodHolds([], [NO_POD])).toBe(false);
    expect(samePodHolds([NO_POD], [UNCHECKED])).toBe(false);
    expect(POD_CHANGED).toMatch(/reload the invoice/);
  });

  it("says Do not pay yet for a POD taken back or an exception opened since the approval", () => {
    expect(podPayReasons([proof()], [])).toEqual([]);
    expect(podPayReasons([proof({ podReceivedAt: null, podCheckedAt: null })], [])).toEqual(["TCZ1: its POD was taken back after the approval and none is in: wait for a POD our team has checked before paying"]);
    expect(podPayReasons([proof({ podCheckedAt: null })], [])).toEqual(["TCZ1: its POD was changed after the approval and our team has not checked it: check the POD before paying"]);
    expect(podPayReasons([proof({ openExceptions: 2 })], [])).toEqual(["TCZ1: a delivery exception was opened after the approval: wait for a manager's decision on it before paying"]);
  });

  it("does not say again what a manager approved knowingly, nor a proof that got better since", () => {
    expect(podPayReasons([proof({ podReceivedAt: null, podCheckedAt: null, openExceptions: 1 })], [NO_POD, EXCEPTION])).toEqual([]);
    // Approved with no POD in; one came and waits for our check: better than at the approval.
    expect(podPayReasons([proof({ podCheckedAt: null })], [NO_POD])).toEqual([]);
    // Approved with the POD unchecked; then it was voided: worse.
    expect(podPayReasons([proof({ podReceivedAt: null, podCheckedAt: null })], [UNCHECKED])).toHaveLength(1);
  });
});

// Test Council S11-Q1 (b): a difference "claimed back from the haulier" is owed back like an accepted claim.
describe("a difference claimed back from the haulier", () => {
  it("is what the line was approved above its expected cost, for that decision only", () => {
    expect(claimedBackOnLine({ invoiced: 10_200, expected: 10_000 }, { action: "CLAIM" })).toBe(200);
    expect(claimedBackOnLine({ invoiced: 10_200, expected: 10_000 }, { action: "ABSORB" })).toBe(0);
    expect(claimedBackOnLine({ invoiced: 10_200, expected: 10_000 }, { action: "RECHARGE" })).toBe(0);
    expect(claimedBackOnLine({ invoiced: 10_200, expected: 10_000 }, null)).toBe(0);
    // A line at or below its expected cost has nothing claimed back.
    expect(claimedBackOnLine({ invoiced: 9_900, expected: 10_000 }, { action: "CLAIM" })).toBe(0);
  });

  it("is expected on the credit note, and said at the payment in its own words", () => {
    // Nothing accepted in the claims file: the 200 claimed back is what the credit note is expected to give.
    expect(creditLine({ ref: "LCZ1", invoiced: 10_200, claimed: 0, acceptedNow: 200, otherCredits: 0, credited: 200 }, 1)).toEqual({ room: 10_200, expected: 200 });
    const line = { ref: "LCZ1", open: 0, openCurrency: "CZK", currency: "CZK" };
    expect(claimPayReasons([{ ...line, owed: 200, claimedBack: 200 }])).toEqual([
      "A credit of 200.00 CZK is owed for LCZ1 (what was above the expected cost, claimed back from the haulier at the approval): enter the haulier's credit note, or pay the invoice less it",
    ]);
    expect(claimPayReasons([{ ...line, owed: 700, claimedBack: 200 }])[0]).toContain("(claimed back from the haulier at the approval, and a claim accepted since)");
    expect(claimPayReasons([{ ...line, owed: 500 }])[0]).toContain("(a claim accepted after the approval)");
  });
});

describe("exact match", () => {
  it("approves automatically when every line and the net total match to the cent", () => {
    const r = matchInvoice(15000.1, [{ expected: 10000, invoiced: 10000 }, { expected: 5000.1, invoiced: 5000.1 }], []);
    expect(r).toEqual({ status: "APPROVED", lineDifferences: [0, 0], difference: 0, mismatches: [] });
  });

  it("needs approval for any difference, even one cent", () => {
    const r = matchInvoice(10000.01, [{ expected: 10000, invoiced: 10000.01 }], []);
    expect(r.status).toBe("NEEDS_APPROVAL");
    expect(r.lineDifferences).toEqual([0.01]);
    expect(r.difference).toBe(0.01);
    expect(r.mismatches).toEqual(["Line 1: invoiced more than expected by 0.01"]);
  });

  it("needs approval when the net total is not the sum of exact lines", () => {
    const r = matchInvoice(10100, [{ expected: 10000, invoiced: 10000 }], []);
    expect(r).toMatchObject({ status: "NEEDS_APPROVAL", lineDifferences: [0], difference: 100 });
    expect(r.mismatches[0]).toMatch(/net total 10100.00 is not the sum of the lines 10000.00/);
  });

  it("is BLOCKED whatever the match while there is a block reason; DRAFT without lines", () => {
    expect(matchInvoice(100, [{ expected: 100, invoiced: 100 }], ["x"]).status).toBe("BLOCKED");
    expect(matchInvoice(0, [], []).status).toBe("DRAFT");
  });
});

describe("VAT bank-account check (ručení za DPH)", () => {
  it("passes a reliable payer paid into a published account, whatever its spelling", () => {
    expect(invoiceBlockReasons(ok, "CZ65 0800 0000 1920 0014 5399")).toEqual([]);
    expect(bankAccountCheck(ok, ACCOUNT)).toMatchObject({ published: true, checkedAt: "2026-10-01" });
  });

  it("blocks an unreliable payer, an unpublished account, an account not listed and a blocked haulier - saying why", () => {
    expect(invoiceBlockReasons({ ...ok, vatUnreliable: true }, ACCOUNT)).toEqual([expect.stringMatching(/unreliable VAT payer/)]);
    expect(invoiceBlockReasons({ ...ok, bankAccountPublished: false }, ACCOUNT)).toEqual([expect.stringMatching(/not marked as published/)]);
    expect(invoiceBlockReasons(ok, "2000145399/0800")).toEqual([expect.stringMatching(/2000145399\/0800 is not one of the haulier's accounts/)]);
    expect(invoiceBlockReasons({ ...ok, blocked: true, blockReason: "Cargo damaged" }, ACCOUNT)).toEqual(["The haulier is blocked: Cargo damaged"]);
    expect(invoiceBlockReasons({ ...ok, vatUnreliable: true, bankAccounts: [] }, ACCOUNT)).toHaveLength(2);
    expect(invoiceBlockReasons(null, ACCOUNT)).toEqual([expect.stringMatching(/no trucking profile/)]);
    expect(bankAccountCheck(ok, "2000145399/0800").published).toBe(false);
    expect(bankAccountCheck(null, ACCOUNT).published).toBeNull();
    // Never checked: the list was typed by hand, so the register has published nothing yet.
    const note = bankAccountCheck({ ...ok, vatCheckedAt: null }, ACCOUNT).note;
    expect(note).toMatch(/typed by hand/);
    expect(note).not.toMatch(/^Published/);
  });
});

describe("invoice as entered", () => {
  const T = "00000000-0000-0000-0000-0000000000f1";
  const base = {
    invoiceNumber: " FV 2026/12 ",
    issueDate: "2026-10-10",
    dueDate: "2026-11-09",
    duzp: "2026-10-09",
    currency: "CZK" as const,
    totalNet: 1000,
    vatAmount: 210,
    totalGross: 1210,
    bankAccount: "CZ65 0800 0000 1920 0014 5399",
    lines: [{ targetKind: "TRIP" as const, targetId: T, invoiced: 1000.004, note: " ok " }],
  };

  it("trims the number, keys it for duplicates, normalises the account and rounds amounts to cents", () => {
    const c = cleanInvoiceInput(base);
    expect(c).toMatchObject({ invoiceNumber: "FV 2026/12", invoiceNumberKey: "FV2026/12", bankAccount: ACCOUNT, lines: [{ invoiced: 1000, note: "ok" }] });
    expect(invoiceNumberKey("fv 2026/12")).toBe("FV2026/12");
  });

  it("refuses a missing number, a bad account, a bad date, a target listed twice", () => {
    expect(() => cleanInvoiceInput({ ...base, invoiceNumber: " " })).toThrow(/number is required/);
    expect(() => cleanInvoiceInput({ ...base, bankAccount: "123" })).toThrow(/bank account/);
    expect(() => cleanInvoiceInput({ ...base, issueDate: "2026-02-30" })).toThrow(/issue date/);
    expect(() => cleanInvoiceInput({ ...base, dueDate: "2026-10-01" })).toThrow(/before the issue date/);
    expect(() => cleanInvoiceInput({ ...base, lines: [base.lines[0]!, base.lines[0]!] })).toThrow(/listed twice/);
    expect(() => cleanInvoiceInput({ ...base, lines: [{ ...base.lines[0]!, targetId: "x" }] })).toThrow(/Line 1/);
  });

  it("wants a reason of 3 to 500 characters", () => {
    expect(cleanReason(" Fuel went up ", "approval")).toBe("Fuel went up");
    expect(() => cleanReason("ok", "approval")).toThrow();
    expect(() => cleanReason("x".repeat(501), "rejection")).toThrow();
  });
});

const snapshot = (amounts: number[], currency: "CZK" | "EUR" = "CZK"): PriceSnapshot => ({
  source: "TARIFF",
  tariffId: null,
  tariffVersionId: null,
  versionNo: null,
  tariffName: "Buy",
  serviceLevel: null,
  currency,
  total: amounts.reduce((a, b) => a + b, 0),
  totalCzk: amounts.reduce((a, b) => a + b, 0),
  lines: amounts.map((amount, i) => ({ code: `L${i}`, label: `Line ${i}`, qty: 1, unit: "trip", unitPrice: amount, amount })),
  ratedAt: "2026-10-01T00:00:00Z",
  overrideReason: null,
});

describe("the real cost reaches the jobs like the estimate", () => {
  it("splits like the weights to the cent (largest remainder), all on the first part when it cannot", () => {
    expect(splitLike(100, [1, 1, 1])).toEqual([33.34, 33.33, 33.33]);
    expect(splitLike(1000.01, [600, 400])).toEqual([600.01, 400]);
    expect(splitLike(50, [0, 0])).toEqual([50, 0]);
    expect(splitLike(50, [-10, 60])).toEqual([50, 0]);
  });

  const TRIP = "00000000-0000-0000-0000-0000000000f1";
  const S1 = "00000000-0000-0000-0000-0000000000d1";
  const S2 = "00000000-0000-0000-0000-0000000000d2";
  const S3 = "00000000-0000-0000-0000-0000000000d3";

  it("an FTL trip: the job's trip rows, over the price lines like their amounts", () => {
    const t: RealTarget = { kind: "TRIP", id: TRIP, tripKind: "FTL", ref: "LCZ2026000001", buy: snapshot([9000, 1000]), jobs: [{ shipmentId: S1, consignmentId: "c1", weight: 1 }] };
    const { allocations, pushes } = realCosts(t, 10500, "CZK", "FV1", () => false);
    expect(pushes).toEqual([
      {
        shipmentId: S1,
        consignmentId: "c1",
        payload: {
          sourceRef: `trucking:trip:${TRIP}`,
          realLines: [
            { description: "LCZ2026000001 · Line 0", amount: 9450, currency: "CZK", invoiceNumber: "FV1" },
            { description: "LCZ2026000001 · Line 1", amount: 1050, currency: "CZK", invoiceNumber: "FV1" },
          ],
        },
      },
    ]);
    expect(allocations).toEqual([{ shipmentId: S1, sourceRef: `trucking:trip:${TRIP}`, amount: 10500, currency: "CZK", internal: false }]);
  });

  it("an LTL trip: one row per Road job, split like the estimate's job shares (largest remainder)", () => {
    // Estimate shares 333.33 / 333.33 / 333.34 of 1000; the invoice says 1000.01.
    const t: RealTarget = {
      kind: "TRIP",
      id: TRIP,
      tripKind: "PICKUP_RUN",
      ref: "LCZ2026000002",
      buy: snapshot([1000]),
      jobs: [
        { shipmentId: S1, consignmentId: "c1", weight: 333.33 },
        { shipmentId: S2, consignmentId: "c2", weight: 333.33 },
        { shipmentId: S3, consignmentId: "c3", weight: 333.34 },
      ],
    };
    const { allocations, pushes } = realCosts(t, 1000.01, "CZK", "FV1", () => false);
    expect(allocations.map((a) => a.amount)).toEqual([333.33, 333.33, 333.35]);
    expect(allocations.reduce((a, x) => a + Math.round(x.amount * 100), 0)).toBe(100001);
    expect(pushes.map((p) => p.payload.sourceRef)).toEqual([S1, S2, S3].map((s) => `trucking:trip:${TRIP}:job:${s}`));
    // An exact invoice reproduces the estimate split exactly.
    expect(realCosts(t, 1000, "CZK", "FV1", () => false).allocations.map((a) => a.amount)).toEqual([333.33, 333.33, 333.34]);
  });

  it("internal jobs get no line: their part stays in Trucking's ledger", () => {
    const t: RealTarget = {
      kind: "TRIP",
      id: TRIP,
      tripKind: "DELIVERY_RUN",
      ref: "LCZ2026000003",
      buy: snapshot([900]),
      jobs: [
        { shipmentId: S1, consignmentId: "c1", weight: 600 },
        { shipmentId: S2, consignmentId: "c2", weight: 300 },
      ],
    };
    const { allocations, pushes } = realCosts(t, 900, "CZK", "FV1", (s) => s === S2);
    expect(pushes.map((p) => p.shipmentId)).toEqual([S1]);
    expect(allocations).toEqual([
      expect.objectContaining({ shipmentId: S1, amount: 600, internal: false }),
      expect.objectContaining({ shipmentId: S2, amount: 300, internal: true }),
    ]);
    const leg: RealTarget = { kind: "PARTNER_LEG", id: "l1", tripKind: null, ref: "TCZ2026000002 partner delivery", buy: snapshot([800], "EUR"), jobs: [{ shipmentId: S2, consignmentId: "c2", weight: 1 }] };
    expect(realCosts(leg, 800, "EUR", "FV1", () => true).pushes).toEqual([]);
    expect(realCosts(leg, 800, "EUR", "FV1", () => false).pushes[0]!.payload).toEqual({ sourceRef: "trucking:leg:l1", realLines: [{ description: "TCZ2026000002 partner delivery · Line 0", amount: 800, currency: "EUR", invoiceNumber: "FV1" }] });
  });
});

describe("claims and credit notes (Owl Council 3, D15, F4 · H4 · F7)", () => {
  it("holds a line while a claim on its trip is open, and says what is owed back after the approval before paying", async () => {
    const { claimHolds, claimPayReasons, CLAIMS_NOT_READ } = await import("../lib/haulierInvoiceRules");
    expect(claimHolds([{ ref: "LCZ1", open: 0, currency: "CZK" }])).toEqual([]);
    expect(claimHolds([{ ref: "LCZ1", open: 1200, currency: "CZK" }])).toEqual([
      "A claim of 1200.00 CZK on LCZ1 is open in the job's claims file: the payment waits until it is accepted, rejected or withdrawn there",
    ]);
    expect(claimPayReasons(null)).toEqual([CLAIMS_NOT_READ]);
    expect(claimPayReasons([{ ref: "LCZ1", open: 0, openCurrency: "EUR", owed: 300, currency: "EUR" }])).toEqual([
      "A credit of 300.00 EUR is owed for LCZ1 (a claim accepted after the approval): enter the haulier's credit note, or pay the invoice less it",
    ]);
  });

  it("holds a line whose claim was given up or lowered in the claims file for a manager (Test Council S7-02)", async () => {
    const { claimGivenUpHolds } = await import("../lib/haulierInvoiceRules");
    expect(claimGivenUpHolds([{ ref: "LCZ1", givenUp: 0, currency: "CZK" }])).toEqual([]);
    expect(claimGivenUpHolds([{ ref: "LCZ1", givenUp: 2500, currency: "CZK" }, { ref: "LCZ2", givenUp: 0, currency: "EUR" }])).toEqual([
      "A claim on LCZ1 was rejected, withdrawn, deleted or lowered in the job's claims file (2500.00 CZK no longer claimed): a manager must approve the payment",
    ]);
  });

  it("owes back what is accepted now, less what the line took off and the credit notes give - never below 0", async () => {
    const { creditOwed } = await import("../lib/haulierInvoiceRules");
    expect(creditOwed(1500, 0, 0)).toBe(1500);
    expect(creditOwed(1500, 1500, 0)).toBe(0);
    expect(creditOwed(1500, 500, 400)).toBe(600);
    expect(creditOwed(100, 500, 0)).toBe(0);
  });

  it("checks a credit note's line against its invoice line: above 0, never more than it still holds; expected is the credit owed", async () => {
    const { creditLine } = await import("../lib/haulierInvoiceRules");
    const line = { ref: "LCZ1", invoiced: 10000, claimed: 0, acceptedNow: 1500, otherCredits: 0, credited: 1500 };
    expect(creditLine(line, 1)).toEqual({ room: 10000, expected: 1500 });
    expect(creditLine({ ...line, otherCredits: 9000, credited: 1000 }, 1)).toEqual({ room: 1000, expected: 0 });
    expect(() => creditLine({ ...line, credited: 0 }, 2)).toThrow("Line 2: what the credit note gives back on LCZ1 must be above 0");
    expect(() => creditLine({ ...line, otherCredits: 9000, credited: 1000.01 }, 1)).toThrow(/at most 1000.00/);
  });

  it("names the trip's real cost after the invoice and its credit notes, in at most 100 characters", async () => {
    const { creditedLabel } = await import("../lib/haulierInvoiceRules");
    expect(creditedLabel("FV 2026/101", ["DOB-7"])).toBe("FV 2026/101 less DOB-7");
    expect(creditedLabel("FV 2026/101", ["DOB-7", "DOB-9"])).toBe("FV 2026/101 less DOB-7, DOB-9");
    const many = Array.from({ length: 12 }, (_, i) => `DOBROPIS-2026-${i}`);
    expect(creditedLabel("FV 2026/101", many)).toBe("FV 2026/101 less 12 credit notes");
  });
});

// Test Council S6-06: a Czech invoice's total rounded to whole crowns is entered as printed.
describe("a total rounded on the paper", () => {
  const paper = (over: Record<string, unknown>) => ({
    invoiceNumber: "FV 77",
    issueDate: "2026-10-10",
    dueDate: null,
    duzp: "2026-10-09",
    currency: "CZK" as const,
    totalNet: 14037.5,
    vatAmount: 2947.88,
    totalGross: 16985,
    bankAccount: ACCOUNT,
    lines: [],
    ...over,
  });

  it("takes a gross within the rounding of net + VAT, kept as printed", () => {
    expect(cleanInvoiceInput(paper({}), "2026-10-12")).toMatchObject({ totalNet: 14037.5, vatAmount: 2947.88, totalGross: 16985 });
    expect(cleanInvoiceInput(paper({ totalGross: 16985.88 }), "2026-10-12").totalGross).toBe(16985.88);
    expect(cleanInvoiceInput(paper({ currency: "EUR", totalGross: 16985.39 }), "2026-10-12").totalGross).toBe(16985.39);
  });

  it("still refuses a gross that is off by more than the rounding: 0.50 CZK, a cent in EUR", () => {
    expect(() => cleanInvoiceInput(paper({ totalGross: 16984.87 }), "2026-10-12")).toThrow(/is not the net total plus VAT \(16985\.38\)/);
    expect(() => cleanInvoiceInput(paper({ totalGross: 16986 }), "2026-10-12")).toThrow(/is not the net total plus VAT/);
    expect(() => cleanInvoiceInput(paper({ currency: "EUR", totalGross: 16985 }), "2026-10-12")).toThrow(/is not the net total plus VAT/);
  });
});

// Test Council S6-02 and S6-Q2 (c): a pick-up run's proof is our gate-in; a POD stamped without a file holds the invoice.
describe("the proof of a pick-up run, and a POD without a file", () => {
  const at = new Date("2026-11-20T10:00:00Z");
  const GATE = "TCZ1: our warehouse has not gated the goods in yet: a manager must approve the payment";

  it("holds a pick-up run's consignment until our gate-in, whatever its POD says; an exception on its pick-up holds too", () => {
    const run = (gateInAt: Date | null, openExceptions = 0): PodProof => ({ ref: "TCZ1", podReceivedAt: null, podCheckedAt: null, openExceptions, pickup: { gateInAt } });
    expect(podHolds([run(null)])).toEqual([GATE]);
    expect(podHolds([run(at)])).toEqual([]);
    expect(podHolds([run(at, 1)])).toEqual(["TCZ1: a delivery exception is open: a manager must approve the payment"]);
    expect(isPodHold(GATE)).toBe(true);
    // Read again like a POD hold: gone once the gate-in is there, said at Mark paid when it is taken back.
    expect(withPodHoldsNow([GATE, "Above 50,000 CZK: a second person must approve the payment"], [run(at)])).toEqual(["Above 50,000 CZK: a second person must approve the payment"]);
    expect(podPayReasons([run(null)], [])).toEqual(["TCZ1: our warehouse took its gate-in back after the approval: wait for the gate-in before paying"]);
    expect(podPayReasons([run(null)], [GATE])).toEqual([]);
  });

  it("holds a checked POD that has no file on record", () => {
    const proof: PodProof = { ref: "TCZ1", podReceivedAt: at, podCheckedAt: at, openExceptions: 0, noFile: true };
    const hold = "TCZ1: POD received was stamped without a POD file on record: a manager must approve the payment";
    expect(podHolds([proof])).toEqual([hold]);
    expect(isPodHold(hold)).toBe(true);
    expect(podHolds([{ ...proof, noFile: false }])).toEqual([]);
  });
});

// Test Council S7-13: a credit note only entered gives nothing back yet.
describe("a credit note that waits for a manager", () => {
  it("leaves the credit owed, and says the note is entered but not approved", () => {
    expect(claimPayReasons([{ ref: "LCZ1", open: 0, openCurrency: "CZK", owed: 1500, currency: "CZK", waiting: 1500 }])).toEqual([
      "A credit of 1500.00 CZK is owed for LCZ1 (a claim accepted after the approval): its credit note of 1500.00 CZK is entered but not approved yet — a manager approves it first, or pay the invoice less the credit",
    ]);
  });
});

// Test Council S7-16: a converted line's rounding is nothing "claimed back".
describe("a converted line within its rounding", () => {
  it("is not above its expected cost, whatever was decided for the other lines", () => {
    expect(claimedBackOnLine({ invoiced: 25000.4, expected: 25000, rate: 25 }, { action: "CLAIM" })).toBe(0);
    expect(claimedBackOnLine({ invoiced: 25002, expected: 25000, rate: 25 }, { action: "CLAIM" })).toBe(2);
    expect(claimedBackOnLine({ invoiced: 25000.4, expected: 25000 }, { action: "CLAIM" })).toBe(0.4);
  });
});

// TC-1241: lines saved together came back in the random order of their ids.
describe("lines are kept in the order entered", () => {
  it("stamps the lines of one save a millisecond apart, first line first", () => {
    const at = new Date("2026-12-10T10:00:00.000Z");
    const times = enteredOrderTimes(3, at);
    expect(times.map((t) => t.toISOString())).toEqual(["2026-12-10T10:00:00.000Z", "2026-12-10T10:00:00.001Z", "2026-12-10T10:00:00.002Z"]);
    expect(enteredOrderTimes(0, at)).toEqual([]);
  });
});
