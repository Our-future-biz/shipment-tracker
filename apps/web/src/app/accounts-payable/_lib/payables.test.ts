import { describe, expect, it } from "vitest";
import {
  HAULIER_UNAVAILABLE,
  payableHint,
  haulierBlockHint,
  actionsFor,
  apRow,
  arrivedOnUnbilledJob,
  claimJobs,
  claimStart,
  differsFromEstimate,
  expectedCheck,
  invoiceCheck,
  raiseClaimState,
  expectedCsv,
  expectedMatches,
  claimedOff,
  haulierChip,
  haulierRow,
  hasNoAmount,
  inTab,
  TOTALS_SOURCE_LABELS,
  totalsSource,
  totalVsLines,
  invoicesCsv,
  lineHref,
  matchesFilters,
  mergeRows,
  paidDayProblem,
  reasonOk,
  rowMarks,
  statusChip,
  supplierOptions,
  payableTileHints,
  tabCount,
  type PayableExpected,
  type PayableHaulier,
  type PayableInvoice,
} from "./payables";
import type { interfaces } from "@/lib/api/client";

const invoice = (over: Partial<PayableInvoice> = {}): PayableInvoice => ({
  id: "inv-1",
  supplierCustomerId: "sup-1",
  haulierId: null,
  supplier: "MSC Czech s.r.o.",
  vendor: "MSC Czech",
  invoiceNumber: "FV-2026-0417",
  kind: "invoice",
  issueDate: "2026-11-03",
  due: "2026-11-17",
  dueSource: "invoice",
  daysOverdue: 0,
  bookedOn: "2026-11-03",
  paidNotBefore: "2026-11-03",
  amounts: [{ currency: "EUR", amount: 12500 }],
  payable: (over.amounts ?? [{ currency: "EUR", amount: 12500 }]).map((a) => ({ ...a, withVat: false })),
  totalNet: null,
  vatAmount: null,
  totalGross: null,
  currency: "EUR",
  status: "booked",
  paidOn: null,
  paidBy: "",
  decidedBy: "",
  decidedAt: null,
  decisionReason: "",
  selfDecision: false,
  source: "reading",
  enteredBy: "libor@example.com",
  document: null,
  lines: [],
  jobs: ["CZFCL00000023", "CZFCL00000030"],
  marks: [],
  claims: [],
  claimed: false,
  mine: false,
  missingAmount: "",
  aboveEstimate: false,
  jobBilled: false,
  arrivedAfterBilling: false,
  version: 3,
  ...over,
});

const haulier = (over: Partial<PayableHaulier> = {}): PayableHaulier => ({
  id: "h-1",
  haulierCustomerId: "hc-1",
  haulierName: "Haulier XY s.r.o.",
  invoiceNumber: "2611004",
  issueDate: "2026-11-05",
  dueDate: "2026-12-05",
  currency: "CZK",
  net: 25620,
  vat: 5380,
  gross: 31000,
  status: "APPROVED",
  paidOn: null,
  claimed: 0,
  refs: ["TCZ2026000022"],
  daysOverdue: 0,
  paymentTracked: true,
  payReasons: [],
  kind: "INVOICE",
  creditsInvoiceNumber: "",
  ...over,
});

const expected = (over: Partial<PayableExpected> = {}): PayableExpected => ({
  lineId: "l-1",
  shipmentId: "s-1",
  jobNumber: "CZFCL00000047",
  customer: "Škoda Auto",
  category: "ocean_freight",
  description: "40HC Hamburg",
  vendor: "Hapag-Lloyd",
  supplierCustomerId: null,
  estimate: 1800,
  currency: "USD",
  jobStatus: "In transit",
  createdOn: "2026-11-01",
  mine: true,
  jobBilled: false,
  fromTrucking: false,
  ...over,
});

describe("tabs", () => {
  it("puts an approved, unpaid invoice in To pay, but not a credit note nor a paid one (D3)", () => {
    expect(inTab(apRow(invoice({ status: "approved" })), "to_pay")).toBe(true);
    expect(inTab(apRow(invoice({ status: "approved", kind: "credit_note" })), "to_pay")).toBe(false);
    expect(inTab(apRow(invoice({ status: "approved", paidOn: "2026-11-10" })), "to_pay")).toBe(false);
    expect(inTab(apRow(invoice({ status: "booked" })), "to_pay")).toBe(false);
  });

  it("lists by status, claim, overdue and paid", () => {
    expect(inTab(apRow(invoice()), "to_approve")).toBe(true);
    expect(inTab(apRow(invoice({ status: "refused" })), "refused")).toBe(true);
    expect(inTab(apRow(invoice({ claimed: true })), "claimed")).toBe(true);
    expect(inTab(apRow(invoice({ daysOverdue: 4 })), "overdue")).toBe(true);
    expect(inTab(apRow(invoice({ paidOn: "2026-11-10", status: "approved" })), "paid")).toBe(true);
    expect(inTab(apRow(invoice()), "expected")).toBe(false);
  });

  it("shows haulier invoices only in All, To pay, Overdue and Paid (D17)", () => {
    const h = haulierRow(haulier());
    expect(inTab(h, "all")).toBe(true);
    expect(inTab(h, "to_pay")).toBe(true);
    expect(inTab(h, "to_approve")).toBe(false);
    expect(inTab(h, "refused")).toBe(false);
    expect(inTab(h, "claimed")).toBe(false);
    expect(inTab(haulierRow(haulier({ status: "NEEDS_APPROVAL" })), "to_pay")).toBe(false);
    expect(inTab(haulierRow(haulier({ paidOn: "2026-11-12" })), "paid")).toBe(true);
    expect(inTab(haulierRow(haulier({ daysOverdue: 2 })), "overdue")).toBe(true);
  });

  it("never lists an approved, unpaid haulier credit note in To pay or Overdue: it is not paid out", () => {
    const credit = haulierRow(haulier({ kind: "CREDIT_NOTE", creditsInvoiceNumber: "2611004", daysOverdue: 3 }));
    expect(inTab(credit, "to_pay")).toBe(false);
    expect(inTab(credit, "overdue")).toBe(false);
    expect(inTab(credit, "all")).toBe(true);
    expect(tabCount("to_pay", { all: 0, toPay: 0, overdue: 0, toApprove: 0, refused: 0, claimed: 0, paid: 0, expected: 0 }, [haulier(), haulier({ id: "h-2", kind: "CREDIT_NOTE" })])).toBe(1);
  });

  it("counts the server's invoices and the haulier invoices a tab lists", () => {
    const counts = { all: 5, toPay: 2, overdue: 1, toApprove: 3, refused: 0, claimed: 1, paid: 1, expected: 9 };
    const hs = [haulier(), haulier({ id: "h-2", status: "REJECTED" })];
    expect(tabCount("all", counts, hs)).toBe(7);
    expect(tabCount("to_pay", counts, hs)).toBe(3);
    expect(tabCount("to_approve", counts, hs)).toBe(3);
    expect(tabCount("expected", counts, hs)).toBe(9);
  });

  it("says Trucking's part under the To pay and Overdue tiles, never 'none overdue' beside an overdue haulier invoice (Council Outlay 16, F7)", () => {
    const counts = { all: 0, toPay: 0, overdue: 0, toApprove: 0, refused: 0, claimed: 0, paid: 0, expected: 0 };
    const late = haulier({ id: "h-2", daysOverdue: 9 });
    const hints = (invoices: PayableHaulier[], over: Partial<typeof counts> = {}, overdue: { currency: string; amount: number }[] = [], status: "included" | "unavailable" = "included") => payableTileHints({ ...counts, ...over }, overdue, { status, invoices });
    expect(hints([haulier(), late])).toEqual({ toPay: "0 approved + 2 from Trucking · with VAT where known · Trucking's not in this sum", overdue: "1 from Trucking" });
    // One that may have been paid before payments were noted is not to pay, as in Trucking.
    expect(hints([haulier({ paymentTracked: false })]).toPay).toBe("0 approved · with VAT where known");
    expect(hints([])).toEqual({ toPay: "0 approved · with VAT where known", overdue: "none overdue" });
    expect(hints([late], { overdue: 1 }, [{ currency: "EUR", amount: 100 }]).overdue).toMatch(/EUR · 1 from Trucking$/);
    expect(hints([], {}, [], "unavailable").overdue).toBe("Trucking's not read");
  });

  it("places haulier invoices among the others by their issue day, newest first", () => {
    const rows = mergeRows([invoice({ id: "a", bookedOn: "2026-11-09" }), invoice({ id: "b", bookedOn: "2026-11-01" })], [haulier({ issueDate: "2026-11-05" })]);
    expect(rows.map((r) => r.key)).toEqual(["ap:a", "h:h-1", "ap:b"]);
  });
});

describe("status and marks", () => {
  it("says Booked, Approved, Refused, and Paid once the payment is noted (D3)", () => {
    expect(statusChip(invoice()).label).toBe("Booked");
    expect(statusChip(invoice({ status: "approved" })).label).toBe("Approved");
    expect(statusChip(invoice({ status: "refused" })).label).toBe("Refused");
    expect(statusChip(invoice({ status: "approved", paidOn: "2026-11-10" })).label).toBe("Paid");
  });

  it("keeps Trucking's own chip for a haulier invoice", () => {
    expect(haulierChip(haulier({ status: "NEEDS_APPROVAL" })).label).toBe("Needs approval");
    expect(haulierChip(haulier({ paidOn: "2026-11-12" })).label).toBe("Paid");
    expect(haulierChip(haulier({ status: "SOMETHING_NEW" })).label).toBe("SOMETHING_NEW");
  });

  // TRC-2248 and the 18 December run: "Claimed" stood on an invoice nobody had approved.
  it("shows the claims taken off a haulier invoice once it is approved", () => {
    expect(claimedOff({ status: "APPROVED", claimed: 900 })).toBe(900);
    expect(claimedOff({ status: "NEEDS_APPROVAL", claimed: 900 })).toBe(0);
    expect(claimedOff({ status: "REJECTED", claimed: 900 })).toBe(0);
    expect(claimedOff({ status: "APPROVED", claimed: 0 })).toBe(0);
  });

  it("names every mark in plain words, overdue and claimed first", () => {
    const marks = rowMarks(invoice({ daysOverdue: 1, claimed: true, marks: ["not_linked", "vat_unreliable"], aboveEstimate: true, jobBilled: true, selfDecision: true }));
    expect(marks.map((m) => m.label)).toEqual(["1 day overdue", "Claimed", "Not linked", "Unreliable VAT payer", "Above estimate", "Job billed", "Self-approval"]);
    expect(marks.every((m) => m.tip.length > 0)).toBe(true);
  });
});

describe("filters", () => {
  const f = { search: "", onlyMine: false, supplier: "" };

  it("searches the supplier, the number and the jobs, diacritics aside", () => {
    expect(matchesFilters(apRow(invoice()), { ...f, search: "fv-2026" })).toBe(true);
    expect(matchesFilters(apRow(invoice()), { ...f, search: "msc 00000030" })).toBe(true);
    expect(matchesFilters(apRow(invoice({ supplier: "Celní služby" })), { ...f, search: "celni" })).toBe(true);
    expect(matchesFilters(apRow(invoice()), { ...f, search: "hapag" })).toBe(false);
  });

  it("keeps only my jobs, leaving haulier invoices out (they name no Person in Charge here)", () => {
    expect(matchesFilters(apRow(invoice({ mine: true })), { ...f, onlyMine: true })).toBe(true);
    expect(matchesFilters(apRow(invoice()), { ...f, onlyMine: true })).toBe(false);
    expect(matchesFilters(haulierRow(haulier()), { ...f, onlyMine: true })).toBe(false);
  });

  it("tells suppliers apart by their Customer Database company, else by the name", () => {
    const rows = [apRow(invoice()), apRow(invoice({ id: "2", supplierCustomerId: null, supplier: "Vanguard" })), haulierRow(haulier())];
    const options = supplierOptions(rows, [expected()]);
    expect(options.map((o) => o.label)).toEqual(["Hapag-Lloyd", "Haulier XY s.r.o.", "MSC Czech s.r.o.", "Vanguard"]);
    const vanguard = options.find((o) => o.label === "Vanguard")!.value;
    expect(matchesFilters(rows[1]!, { ...f, supplier: vanguard })).toBe(true);
    expect(matchesFilters(rows[0]!, { ...f, supplier: vanguard })).toBe(false);
    const hapag = options.find((o) => o.label === "Hapag-Lloyd")!.value;
    expect(expectedMatches(expected(), { ...f, supplier: hapag })).toBe(true);
  });
});

const line = (over: Partial<interfaces.PayableLineItem> = {}): interfaces.PayableLineItem => ({
  lineId: "ln-1",
  kind: "job",
  shipmentId: "s-23",
  masterJobId: null,
  jobNumber: "CZFCL00000023",
  customer: "Škoda Auto",
  category: "ocean_freight",
  description: "",
  estimate: 4000,
  estCurrency: "EUR",
  amount: 4000,
  currency: "EUR",
  difference: 0,
  jobInvoicingStatus: "Not Invoiced",
  ...over,
});

describe("the operator's checks", () => {
  it("differs from estimate when a line's difference is not 0, never when none can be worked out", () => {
    expect(differsFromEstimate(invoice({ lines: [line({ difference: 200 })] }))).toBe(true);
    expect(differsFromEstimate(invoice({ lines: [line(), line({ lineId: "ln-2", difference: -0.5 })] }))).toBe(true);
    expect(differsFromEstimate(invoice({ lines: [line(), line({ lineId: "ln-2", difference: null })] }))).toBe(false);
    expect(differsFromEstimate(invoice({ lines: [line({ difference: 0.001 })] }))).toBe(false);
    expect(differsFromEstimate(invoice())).toBe(false);
  });

  it("arrived on a job not yet billed unless a job is billed or the invoice was refused", () => {
    expect(arrivedOnUnbilledJob(invoice())).toBe(true);
    expect(arrivedOnUnbilledJob(invoice({ jobBilled: true }))).toBe(false);
    expect(arrivedOnUnbilledJob(invoice({ status: "refused" }))).toBe(false);
  });

  it("takes arrived after billing from the server, and leaves haulier invoices out of every check", () => {
    expect(invoiceCheck(apRow(invoice({ arrivedAfterBilling: true })), "after_billing")).toBe(true);
    expect(invoiceCheck(apRow(invoice()), "after_billing")).toBe(false);
    expect(invoiceCheck(apRow(invoice()), "unbilled_job")).toBe(true);
    expect(invoiceCheck(apRow(invoice({ lines: [line({ difference: 5 })] })), "differs")).toBe(true);
    for (const c of ["differs", "unbilled_job", "after_billing"] as const) expect(invoiceCheck(haulierRow(haulier()), c)).toBe(false);
  });

  it("keeps an expected cost whose job is billed already", () => {
    expect(expectedCheck(expected({ jobBilled: true }), "job_billed")).toBe(true);
    expect(expectedCheck(expected(), "job_billed")).toBe(false);
  });
});

describe("raise a claim (D15)", () => {
  it("is offered on every invoice but a refused one, and needs a shipment to be raised on", () => {
    expect(raiseClaimState(invoice({ lines: [line()] }))).toEqual({ shown: true, blocked: "" });
    expect(raiseClaimState(invoice({ status: "approved", paidOn: "2026-11-10", lines: [line()] })).shown).toBe(true);
    expect(raiseClaimState(invoice({ status: "refused", lines: [line()] })).shown).toBe(false);
    const masterOnly = raiseClaimState(invoice({ lines: [line({ kind: "master_job", shipmentId: null, masterJobId: "m-1" })] }));
    expect(masterOnly.shown).toBe(true);
    expect(masterOnly.blocked).not.toBe("");
  });

  it("lists the shipments of its job lines once each, in line order", () => {
    const lines = [
      line({ lineId: "a", shipmentId: "s-30", jobNumber: "CZFCL00000030" }),
      line({ lineId: "b" }),
      line({ lineId: "c", shipmentId: "s-30", jobNumber: "CZFCL00000030" }),
      line({ lineId: "d", kind: "master_job", shipmentId: null, masterJobId: "m-1", jobNumber: "MCZ00000006" }),
    ];
    expect(claimJobs(invoice({ lines }))).toEqual([
      { shipmentId: "s-30", jobNumber: "CZFCL00000030" },
      { shipmentId: "s-23", jobNumber: "CZFCL00000023" },
    ]);
  });

  it("starts the claim on the invoice, with the supplier as the lines name it, its number and currency", () => {
    const start = claimStart(invoice());
    expect(start.values).toEqual({ supplierInvoiceId: "inv-1", supplier: "MSC Czech", invoiceNumber: "FV-2026-0417", claimCurrency: "EUR" });
    expect(start.option).toEqual({ value: "inv-1", label: "MSC Czech · FV-2026-0417", vendor: "MSC Czech", invoiceNumber: "FV-2026-0417", currency: "EUR" });
    expect(claimStart(invoice({ vendor: "", currency: "", amounts: [{ currency: "USD", amount: 5 }] })).values).toMatchObject({ supplier: "MSC Czech s.r.o.", claimCurrency: "USD" });
  });
});

describe("actions", () => {
  it("offers nothing but the details to someone who is not a manager (D5)", () => {
    const a = actionsFor(invoice(), false);
    expect(Object.entries(a).filter(([, s]) => s.shown).map(([k]) => k)).toEqual(["editDetails"]);
    expect(actionsFor(invoice({ status: "approved" }), false).editDetails.shown).toBe(false);
  });

  it("lets a manager approve a linked booked invoice, refuse it and link its supplier", () => {
    const a = actionsFor(invoice(), true);
    expect(a.approve).toEqual({ shown: true, blocked: "" });
    expect(a.refuse.shown).toBe(true);
    expect(a.linkSupplier.shown).toBe(true);
    expect(a.markPaid.shown).toBe(false);
  });

  it("holds the approval of an invoice not linked, or failing the VAT register (D13, D14)", () => {
    expect(actionsFor(invoice({ supplierCustomerId: null, marks: ["not_linked"] }), true).approve.blocked).toMatch(/Link the supplier first/);
    expect(actionsFor(invoice({ marks: ["account_not_published"] }), true).approve.blocked).toMatch(/not published/);
  });

  it("greys Approve on an invoice the manager entered while another manager can approve it (four eyes, A8)", () => {
    // invoice() was entered by libor@example.com
    const own = actionsFor(invoice(), true, { email: "Libor@Example.com ", anotherManager: true });
    expect(own.approve).toEqual({ shown: true, blocked: "You entered this invoice: another manager approves it" });
    // the sole manager approves it (marked as their own decision), someone else's entry is open, users unknown: not greyed
    expect(actionsFor(invoice(), true, { email: "libor@example.com", anotherManager: false }).approve.blocked).toBe("");
    expect(actionsFor(invoice(), true, { email: "eva@example.com", anotherManager: true }).approve.blocked).toBe("");
    expect(actionsFor(invoice(), true, null).approve.blocked).toBe("");
    // an invoice gathered from lines has no enterer
    expect(actionsFor(invoice({ enteredBy: "" }), true, { email: "", anotherManager: true }).approve.blocked).toBe("");
  });

  it("pays only an approved, unpaid invoice with no open claim (D11, D15)", () => {
    expect(actionsFor(invoice({ status: "approved" }), true).markPaid).toEqual({ shown: true, blocked: "" });
    expect(actionsFor(invoice({ status: "approved", claimed: true }), true).markPaid.blocked).toMatch(/claim/);
    const paid = actionsFor(invoice({ status: "approved", paidOn: "2026-11-10" }), true);
    expect(paid.markPaid.shown).toBe(false);
    expect(paid.takeBackPayment.shown).toBe(true);
    expect(paid.takeBackApproval.shown).toBe(false);
    expect(paid.refuse.shown).toBe(false);
    expect(paid.editDetails.shown).toBe(false);
  });

  it("greys Approve and Mark paid on an invoice with no amount, with the reason (User Council A1)", () => {
    const none = invoice({ amounts: [] });
    expect(hasNoAmount(none)).toBe(true);
    expect(hasNoAmount(invoice())).toBe(false);
    expect(actionsFor(none, true).approve).toEqual({ shown: true, blocked: expect.stringMatching(/has no amount yet: fill in the real cost on its job's buying line/) });
    // Said before the supplier link: the amount comes first.
    expect(actionsFor(invoice({ amounts: [], supplierCustomerId: null }), true).approve.blocked).toMatch(/no amount/);
    expect(actionsFor(invoice({ amounts: [], status: "approved" }), true).markPaid.blocked).toMatch(/no amount/);
    // Refusing it stays open.
    expect(actionsFor(none, true).refuse).toEqual({ shown: true, blocked: "" });
  });

  // Mock council M2: one amount of two typed was approved and paid short; the server names the empty line per invoice.
  it("greys Approve and Mark paid while any line has no amount, with the server's reason", () => {
    const reason = "The real cost of CZ00000028 · THC is not in yet: fill it in on the job's buying line before this invoice is approved or paid";
    expect(actionsFor(invoice({ missingAmount: reason }), true).approve).toEqual({ shown: true, blocked: reason });
    expect(actionsFor(invoice({ missingAmount: reason, status: "approved" }), true).markPaid).toEqual({ shown: true, blocked: reason });
    expect(actionsFor(invoice({ missingAmount: reason }), true).refuse).toEqual({ shown: true, blocked: "" });
  });

  it("leaves a refused invoice as it was", () => {
    const a = actionsFor(invoice({ status: "refused" }), true);
    expect(Object.values(a).some((s) => s.shown)).toBe(false);
  });

  it("asks a reason of three characters at least, and a paid day between booking and today", () => {
    expect(reasonOk("  no ")).toBe(false);
    expect(reasonOk("Wrong rate")).toBe(true);
    const received = invoice({ bookedOn: "2026-11-03", paidNotBefore: "2026-11-03" });
    expect(paidDayProblem("2026-11-18", "2026-11-17", received)).toMatch(/after today/);
    expect(paidDayProblem("2026-11-01", "2026-11-17", received)).toMatch(/before it was booked/);
    expect(paidDayProblem("2026-11-17", "2026-11-17", received)).toBe("");
    // Never stamped received (a master job's, gathered from older lines): any past day, as the server allows.
    // It goes by the received day the server checks, not by the booked day shown.
    expect(paidDayProblem("2025-01-10", "2026-11-17", invoice({ bookedOn: "2026-11-03", paidNotBefore: null }))).toBe("");
  });
});

describe("CSV (D20)", () => {
  it("writes one line per invoice and currency, and haulier invoices with VAT", () => {
    const rows = invoicesCsv([apRow(invoice({ amounts: [{ currency: "EUR", amount: 100 }, { currency: "USD", amount: -5 }] })), haulierRow(haulier())]);
    expect(rows[0]![0]).toBe("Source");
    expect(rows).toHaveLength(4);
    expect(rows[1]!.slice(10, 13)).toEqual(["100.00", "EUR", "without VAT"]);
    expect(rows[2]!.slice(10, 12)).toEqual(["-5.00", "USD"]);
    expect(rows[3]![0]).toBe("Trucking");
    expect(rows[3]!.slice(10, 13)).toEqual(["31000.00", "CZK", "with VAT"]);
  });

  it("writes the full amount to pay, marked with VAT, once the invoice's total is known", () => {
    const rows = invoicesCsv([apRow(invoice({ payable: [{ currency: "EUR", amount: 15125, withVat: true }] }))]);
    expect(rows[1]!.slice(10, 13)).toEqual(["15125.00", "EUR", "with VAT"]);
  });

  it("writes the expected costs one line each, the charge by its name", () => {
    expect(expectedCsv([expected()])).toEqual([
      ["Job", "Customer", "Charge", "Description", "Vendor", "Estimate", "Currency", "Job status", "Created on"],
      ["CZFCL00000047", "Škoda Auto", "Ocean freight (OF / BAS)", "40HC Hamburg", "Hapag-Lloyd", "1800.00", "USD", "In transit", "2026-11-01"],
    ]);
  });
});

describe("the amount to pay (payableHint)", () => {
  it("says whether it is the invoice's total with VAT or only what the lines bill", () => {
    const none = { totalNet: null, vatAmount: null, totalGross: null };
    const of = (...withVat: boolean[]) => payableHint({ ...none, payable: withVat.map((v, i) => ({ currency: `C${i}`, amount: 1, withVat: v })) });
    expect(of(true)).toBe("The invoice's total with VAT");
    expect(of(true, false)).toMatch(/where the invoice's total is known/);
    expect(of(false)).toMatch(/not known/);
    expect(of()).toBe("No amount yet");
    // A total below its lines is known, but is not what is paid (server payableAmounts).
    const lines = [{ currency: "EUR", amount: 600, withVat: false }];
    expect(payableHint({ ...none, totalGross: "500.00", payable: lines })).toMatch(/total does not fit them/);
    expect(payableHint({ ...none, totalNet: "500.00", vatAmount: "0.00", payable: lines })).toMatch(/total does not fit them/);
    expect(payableHint({ ...none, totalNet: "500.00", payable: lines })).toMatch(/not known/);
  });
});

describe("links", () => {
  it("opens a shipment's line on its Costs Breakdown and a master job's on the master jobs page", () => {
    expect(lineHref({ kind: "job", shipmentId: "s-1", masterJobId: null })).toBe("/shipments/s-1?tab=costs");
    expect(lineHref({ kind: "master_job", shipmentId: null, masterJobId: "m-1" })).toBe("/master-jobs?open=m-1");
  });
});

describe("the invoice's own totals (User Council, Anything new 2)", () => {
  const typedEvent = { action: "details_changed", payload: { totalNet: { from: null, to: "1450.00" } } };
  const dateEvent = { action: "details_changed", payload: { dueDate: { from: null, to: "2026-12-18" } } };

  it("says totals typed in Edit details… are typed by hand, not read", () => {
    const typed = invoice({ source: "typed", totalNet: "1450.00", currency: "USD" });
    expect(totalsSource(typed, [typedEvent])).toBe("typed");
    expect(TOTALS_SOURCE_LABELS.typed).toMatch(/Typed by hand/);
    // Only a change of a total counts, not of a date.
    expect(totalsSource(invoice({ totalNet: "1450.00" }), [dateEvent])).toBe("read");
    expect(totalsSource(invoice({ totalNet: "1450.00" }), [typedEvent])).toBe("read_then_typed");
    expect(totalsSource(invoice(), [typedEvent])).toBe("none");
  });

  it("warns when the total without VAT is not what the job lines bill, with both figures", () => {
    expect(totalVsLines(invoice({ totalNet: "12500.00" }))).toBeNull();
    expect(totalVsLines(invoice())).toBeNull();
    expect(totalVsLines(invoice({ totalNet: "1450.00", currency: "USD", amounts: [] }))).toEqual({ total: 1450, currency: "USD", lines: [] });
    expect(totalVsLines(invoice({ totalNet: "12000" }))).toEqual({ total: 12000, currency: "EUR", lines: [{ currency: "EUR", amount: 12500 }] });
    // Another currency, or two, is not the same figure.
    expect(totalVsLines(invoice({ totalNet: "12500", currency: "USD" }))).not.toBeNull();
    expect(totalVsLines(invoice({ totalNet: "12500", amounts: [{ currency: "EUR", amount: 12500 }, { currency: "USD", amount: 5 }] }))).not.toBeNull();
    // No currency typed: the lines' one.
    expect(totalVsLines(invoice({ totalNet: "12500", currency: "" }))).toBeNull();
    // A credit note's total written without its minus.
    expect(totalVsLines(invoice({ kind: "credit_note", totalNet: "300", amounts: [{ currency: "EUR", amount: -300 }] }))).toBeNull();
    // A refused invoice owes nothing: its refused lines are not compared (User Council review, Minor 6).
    expect(totalVsLines(invoice({ status: "refused", totalNet: "12000" }))).toBeNull();
  });
});

describe("a haulier's credit note in Accounts Payable (Owl Council 3, F4 · H4)", () => {
  it("is Settled once noted in Trucking, not Paid", () => {
    expect(haulierChip({ status: "APPROVED", paidOn: "2026-11-10", kind: "CREDIT_NOTE" })).toMatchObject({ label: "Settled", tone: "green" });
    expect(haulierChip({ status: "APPROVED", paidOn: "2026-11-10", kind: "INVOICE" })).toMatchObject({ label: "Paid" });
  });
});

describe("what the page says of Trucking's haulier invoices", () => {
  it("says they could not be read, not that Trucking is off, when the server could not read them", () => {
    expect(haulierBlockHint("unavailable")).toBe(HAULIER_UNAVAILABLE);
    expect(HAULIER_UNAVAILABLE).toMatch(/could not be read just now/);
    expect(HAULIER_UNAVAILABLE).toMatch(/Expected/);
    expect(HAULIER_UNAVAILABLE).not.toMatch(/switched on/);
    expect(haulierBlockHint("included")).toMatch(/never added to the totals/);
    // Nobody is told to ask a superadmin: Trucking is open to every office role.
    expect(haulierBlockHint("included")).not.toMatch(/superadmin|switched/);
  });
});
