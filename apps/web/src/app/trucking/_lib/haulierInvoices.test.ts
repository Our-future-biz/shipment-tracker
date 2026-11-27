import { describe, expect, it } from "vitest";
import { APIError, ErrCode } from "@/lib/api/client";
import {
  approveHint,
  paymentState,
  differenceText,
  entryProblems,
  entrySummary,
  invoiceDecisionState,
  lineDifference,
  ourDueDay,
  paperWarnings,
  payReasonProblem,
  payReasonsOf,
  resaveRequest,
  resaveState,
  vatBlockers,
  type EntryHeader,
  type EntryLine,
} from "./haulierInvoices";

const target = (id: string, expected: number, currency: "CZK" | "EUR" = "CZK") => ({ kind: "TRIP" as const, id, ref: `LCZ${id}`, date: "2026-10-01", expected, claimed: 0, currency, alreadyInvoiced: false });
const header: EntryHeader = { invoiceNumber: "FV-1", issueDate: "2026-10-10", currency: "CZK", totalNet: 15000, vatAmount: 3150, totalGross: 18150, bankAccount: "19-2000145399/0800" };

describe("invoice difference", () => {
  it("is invoiced minus expected, per line and in words", () => {
    expect(lineDifference(10250, 10000)).toBe(250);
    expect(lineDifference(null, 10000)).toBe(-10000);
    expect(differenceText(250, "CZK")).toBe("+250 CZK");
    expect(differenceText(-100.5, "EUR")).toBe("−100.50 EUR");
    expect(differenceText(0.001, "CZK")).toBe("Exact");
  });

  it("is exact only when every line and the net total match", () => {
    const lines: EntryLine[] = [
      { target: target("1", 10000), invoiced: 10000, note: "" },
      { target: target("2", 5000), invoiced: 5000, note: "" },
    ];
    expect(entrySummary(lines, header)).toEqual({ expected: 15000, invoiced: 15000, difference: 0, netDiffers: false, exact: true });
    expect(entrySummary(lines, { totalNet: 15100 }).exact).toBe(false);
    const off = [lines[0]!, { ...lines[1]!, invoiced: 5200 }];
    expect(entrySummary(off, { totalNet: 15200 })).toMatchObject({ difference: 200, exact: false });
    // Two differences that cancel out are still not an exact match.
    expect(entrySummary([{ ...lines[0]!, invoiced: 10100 }, { ...lines[1]!, invoiced: 4900 }], header).exact).toBe(false);
  });
});

describe("the Approve dialog", () => {
  it("says how far the invoice is off, or why an exact match was held — never that it differs by Exact", () => {
    expect(approveHint({ difference: 250, currency: "CZK", holdReasons: [] })).toMatch(/^The invoice differs from the expected cost by \+250 CZK\. Approving puts/);
    const held = approveHint({ difference: 0, currency: "CZK", holdReasons: ["The bank account changed 3 days ago", "Entered by you"] });
    expect(held).toMatch(/^The invoice matches the expected cost exactly but was held for a manager, for the reasons shown on the invoice\. Approving/);
    expect(held).not.toContain("Exact");
    // Lines that are off but add up to the expected total.
    expect(approveHint({ difference: 0, currency: "CZK", holdReasons: [] })).toMatch(/^The invoice's total matches the expected cost, but not line by line\./);
  });
});

describe("invoice entry", () => {
  const lines: EntryLine[] = [{ target: target("1", 15000), invoiced: 15000, note: "" }];

  it("is ready with haulier, header, lines and a valid account", () => {
    expect(entryProblems("h1", header, lines)).toEqual([]);
  });

  it("says what is missing", () => {
    expect(entryProblems(null, { ...header, invoiceNumber: "" }, [])).toEqual(["Choose the haulier", "Enter the invoice number", "Tick at least one trip or partner delivery"]);
    expect(entryProblems("h1", { ...header, totalGross: 18000 }, lines)).toEqual(["Net + VAT does not give the gross total"]);
    expect(entryProblems("h1", header, [{ ...lines[0]!, target: target("1", 600, "EUR") }])).toEqual(["Every line must be in CZK, the invoice currency"]);
    expect(entryProblems("h1", { ...header, bankAccount: "124/0800" }, lines)[0]).toMatch(/check digit/);
  });
});

describe("VAT-register block", () => {
  const ok = { vatUnreliable: false, bankAccountPublished: true, bankAccounts: ["19-2000145399/0800"], blocked: false };

  it("finds nothing for a clean haulier paid to a published account", () => {
    expect(vatBlockers(ok, "CZ65 0800 0000 1920 0014 5399")).toEqual([]);
  });

  it("names each reason with how to fix it", () => {
    const all = vatBlockers({ vatUnreliable: true, bankAccountPublished: false, bankAccounts: [], blocked: true }, "2000145399/0800");
    expect(all.map((b) => b.problem)).toEqual([
      "The haulier is blocked",
      "The haulier is an unreliable VAT payer",
      "The haulier's bank account is not published in the VAT register",
      "The invoice's bank account is not one of the haulier's published accounts",
    ]);
    expect(all[3]!.fix).toMatch(/Published bank accounts/);
  });

  it("pays a Czech VAT payer only into a Czech account, and leaves the account rules out for a haulier abroad (Owl Council 3, C6)", () => {
    const czech = { dic: "CZ12345678", country: "CZ" };
    const german = { dic: "DE123456789", country: "DE" };
    const abroad = vatBlockers(ok, "DE89 3704 0044 0532 0130 00", czech);
    expect(abroad.map((b) => b.problem)).toEqual(["The invoice's bank account is not a Czech account"]);
    expect(abroad[0]!.fix).toMatch(/VAT id and country in the Customer Database/);
    // A Czech IBAN is a Czech account.
    expect(vatBlockers(ok, "CZ65 0800 0000 1920 0014 5399", czech)).toEqual([]);
    // Nothing known of the haulier: read the strict way, as a Czech VAT payer.
    expect(vatBlockers(ok, "DE89370400440532013000", null)).toHaveLength(1);
    // A German haulier: no account rule, but unreliable or blocked still count.
    expect(vatBlockers({ ...ok, bankAccountPublished: false, bankAccounts: [] }, "DE89370400440532013000", german)).toEqual([]);
    expect(vatBlockers({ ...ok, blocked: true }, "DE89370400440532013000", german).map((b) => b.problem)).toEqual(["The haulier is blocked"]);
    // A Czech company that is no VAT payer (no VAT id): no account rule either.
    expect(vatBlockers({ ...ok, bankAccounts: [] }, "2000145399/0800", { dic: "", country: "CZ" })).toEqual([]);
  });
});

describe("approve / reject", () => {
  it("lets only a manager decide an invoice that needs approval, and nobody approve a blocked one", () => {
    expect(invoiceDecisionState({ status: "NEEDS_APPROVAL" }, true)).toEqual({ approve: null, reject: null });
    expect(invoiceDecisionState({ status: "NEEDS_APPROVAL" }, false).approve).toMatch(/Only a manager/);
    expect(invoiceDecisionState({ status: "BLOCKED" }, true).approve).toMatch(/nobody can approve/);
    expect(invoiceDecisionState({ status: "BLOCKED" }, true).reject).toBeNull();
    expect(invoiceDecisionState({ status: "APPROVED" }, true).approve).toBe("Already decided");
  });
});

describe("paymentState (Council Outlay 7, step 6b)", () => {
  it("lets a manager note an approved invoice as paid, and take a payment back; nobody pays an invoice not approved", () => {
    const paid = { paidOn: "2026-10-20", byName: "Jana", at: "2026-10-20T09:00:00Z" };
    expect(paymentState({ status: "APPROVED", payment: null }, true)).toEqual({ pay: null, unpay: "Not paid" });
    expect(paymentState({ status: "APPROVED", payment: null }, false).pay).toMatch(/Only a manager/);
    expect(paymentState({ status: "APPROVED", payment: paid }, true)).toEqual({ pay: "Already paid", unpay: null });
    expect(paymentState({ status: "NEEDS_APPROVAL", payment: null }, true).pay).toMatch(/Only an approved invoice/);
  });
});

// Owl Council 3, step 3 part 2 (D16, F7, D12): the invoice's own papers, our due date, and an open
// invoice saved again as it is.
describe("the invoice's own papers", () => {
  it("says before saving what will keep the invoice from approving itself", () => {
    expect(paperWarnings({ hasFile: true, duzp: "2026-10-09", dic: "CZ1", currency: "CZK", totalGross: 50_000 })).toEqual([]);
    expect(paperWarnings({ hasFile: false, duzp: null, dic: "CZ1", currency: "CZK", totalGross: 60_500 })).toEqual([
      "No copy attached: the payment waits, and nobody can approve it until the copy is attached",
      "No DUZP: the payment of a VAT payer's invoice waits for it",
      "Above 50,000 CZK: a second person approves the payment",
    ]);
    expect(paperWarnings({ hasFile: true, duzp: null, dic: "", currency: "EUR", totalGross: 99_000 })).toEqual([]);
  });

  it("counts the day we pay by from the day we received it", () => {
    expect(ourDueDay("2026-10-12", 30)).toBe("2026-11-11");
    expect(ourDueDay(null, 30)).toBeNull();
    expect(ourDueDay("2026-10-12", null)).toBeNull();
  });

  it("lets no manager approve while the copy is missing", () => {
    expect(invoiceDecisionState({ status: "NEEDS_APPROVAL", fileName: null }, true).approve).toBe("Attach the copy of the invoice first: no payment is approved without it");
    expect(invoiceDecisionState({ status: "NEEDS_APPROVAL", fileName: "inv.pdf" }, true).approve).toBeNull();
  });
});

describe("an open invoice saved again", () => {
  const inv = {
    haulierCustomerId: "h",
    invoiceNumber: "FV 1",
    issueDate: "2026-10-10",
    statedDueDate: "2026-11-09",
    receivedOn: null,
    createdAt: "2026-10-12T09:00:00.000Z",
    duzp: "2026-10-09",
    currency: "CZK" as const,
    totalNet: 100,
    vatAmount: 21,
    totalGross: 121,
    bankAccount: "19-2000145399/0800",
    lines: [{ id: "l1", target: { kind: "TRIP" as const, id: "t1", ref: "LCZ1" }, expected: 100, claimed: 0, invoiced: 100, difference: 0, currency: "CZK" as const, note: "x" }],
    version: 4,
  };

  it("sends the printed due date, the day received (an older one's entry day) and the lines as they are, with a copy when attached", () => {
    expect(resaveRequest(inv)).toEqual({
      haulierCustomerId: "h",
      invoiceNumber: "FV 1",
      issueDate: "2026-10-10",
      dueDate: "2026-11-09",
      receivedOn: "2026-10-12",
      duzp: "2026-10-09",
      currency: "CZK",
      totalNet: 100,
      vatAmount: 21,
      totalGross: 121,
      bankAccount: "19-2000145399/0800",
      lines: [{ targetKind: "TRIP", targetId: "t1", invoiced: 100, note: "x" }],
      version: 4,
    });
    expect(resaveRequest({ ...inv, receivedOn: "2026-10-11" }, { fileName: "inv.pdf", fileBase64: "JVBERi0=" })).toMatchObject({ receivedOn: "2026-10-11", fileName: "inv.pdf", fileBase64: "JVBERi0=" });
  });

  it("is offered only while the invoice is open", () => {
    expect(resaveState({ status: "NEEDS_APPROVAL" })).toBeNull();
    expect(resaveState({ status: "BLOCKED" })).toBeNull();
    expect(resaveState({ status: "APPROVED" })).toBe("Only an open invoice is saved again");
  });
});

describe("a payment noted against the VAT register's word (Owl Council 3, D14 (a), H1)", () => {
  const refused = (details: Record<string, unknown> | undefined, code = ErrCode.FailedPrecondition) => new APIError(400, { code, message: "Before noting the payment: …", details });

  it("reads why the server refused it for the day chosen, and nothing from another refusal", () => {
    expect(payReasonsOf(refused({ payReasons: ["The VAT register was last checked on 01.11.2026, more than 7 days before the payment: check it again"] }))).toEqual([
      "The VAT register was last checked on 01.11.2026, more than 7 days before the payment: check it again",
    ]);
    expect(payReasonsOf(refused(undefined))).toBeNull();
    expect(payReasonsOf(refused({ payReasons: [] }))).toBeNull();
    expect(payReasonsOf(refused({ payReasons: [1] }))).toBeNull();
    expect(payReasonsOf(refused({ payReasons: ["x"] }, ErrCode.PermissionDenied))).toBeNull();
    expect(payReasonsOf(new Error("network"))).toBeNull();
  });

  it("asks why it was paid all the same while something is against paying, and nothing otherwise", () => {
    expect(payReasonProblem([], "")).toBeNull();
    expect(payReasonProblem(["The haulier is an unreliable VAT payer"], "  ")).toBe("Say why it was paid all the same");
    expect(payReasonProblem(["The haulier is an unreliable VAT payer"], "Paid on 20.11. before the register listed it")).toBeNull();
  });
});
