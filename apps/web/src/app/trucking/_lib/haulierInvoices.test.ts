import { describe, expect, it } from "vitest";
import { APIError, ErrCode } from "@/lib/api/client";
import {
  aboveExpected,
  approvalBannerText,
  approveHint,
  differenceDecisionText,
  convertedLine,
  czechVatPayer,
  creditDraft,
  creditNoteProblems,
  creditNoteRequest,
  creditSummary,
  docLabel,
  listTotal,
  paymentState,
  differenceText,
  BLIND_ENTRY,
  editDraft,
  editProblems,
  editRequest,
  entryHint,
  entryProblems,
  entrySummary,
  grossRounding,
  invoiceDecisionState,
  lineDifference,
  ourDueDay,
  paperWarnings,
  papersVatPayer,
  payReasonProblem,
  resaveRequest,
  resaveState,
  vatBlockers,
  ruledIdentity,
  pohodaLine,
  type EntryHeader,
  type EntryLine,
} from "./haulierInvoices";
import { payReasonsOf } from "@/lib/payReasons";

/** The server's word on the reader (HaulierInvoicePermissions). */
const MAY = { canApprove: true, approveRefusal: null };
const NOT_MANAGER = { canApprove: false, approveRefusal: "Only a manager can approve a haulier invoice" };

const target = (id: string, expected: number, currency: "CZK" | "EUR" = "CZK") => ({ kind: "TRIP" as const, id, ref: `LCZ${id}`, date: "2026-10-01", expected, claimed: 0, claimOpen: 0, currency, alreadyInvoiced: false });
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
    expect(entrySummary(lines, header)).toEqual({ expected: 15000, invoiced: 15000, difference: 0, netDiffers: false, converted: 0, exact: true });
    expect(entrySummary(lines, { totalNet: 15100 }).exact).toBe(false);
    const off = [lines[0]!, { ...lines[1]!, invoiced: 5200 }];
    expect(entrySummary(off, { totalNet: 15200 })).toMatchObject({ difference: 200, exact: false });
    // Two differences that cancel out are still not an exact match.
    expect(entrySummary([{ ...lines[0]!, invoiced: 10100 }, { ...lines[1]!, invoiced: 4900 }], header).exact).toBe(false);
  });
});

describe("the Approve dialog", () => {
  const line = (ref: string, invoiced: number, difference: number) =>
    ({ id: ref, target: { kind: "TRIP" as const, id: ref, ref }, expected: invoiced - difference, claimed: 0, invoiced, difference, currency: "CZK" as const, note: "", price: null });
  const exact = { totalNet: 1500, lines: [line("LCZ1", 1000, 0), line("LCZ2", 500, 0)] };
  // TC-1262: expected 1 000 + 500, invoiced 1 100 + 400.
  const crossed = { totalNet: 1500, lines: [line("LCZ1", 1100, 100), line("LCZ2", 400, -100)] };

  it("says how far the invoice is off, or why an exact match was held — never that it differs by Exact", () => {
    expect(approveHint({ difference: 250, currency: "CZK", holdReasons: [], ...exact })).toMatch(/^The invoice differs from the expected cost by \+250 CZK\. Approving puts/);
    const held = approveHint({ difference: 0, currency: "CZK", holdReasons: ["The bank account changed 3 days ago", "Entered by you"], ...exact });
    expect(held).toMatch(/^The invoice matches the expected cost exactly but was held for a manager, for the reasons shown on the invoice\. Approving/);
    expect(held).not.toContain("Exact");
    // Lines that are off but add up to the expected total.
    expect(approveHint({ difference: 0, currency: "CZK", holdReasons: [], ...crossed })).toMatch(/^The invoice's total matches the expected cost, but not line by line\./);
  });

  it("never calls lines that are off an exact match, even when the invoice was also held for another reason", () => {
    const hint = approveHint({ difference: 0, currency: "CZK", holdReasons: ["Entered by you"], ...crossed });
    expect(hint).toMatch(/^The invoice's total matches the expected cost, but not line by line\./);
    expect(hint).not.toContain("exactly");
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
    // A CZK price never goes on an EUR invoice (an EUR price on a CZK one does: Owl Council 3, F7).
    expect(entryProblems("h1", { ...header, currency: "EUR" }, lines)).toEqual(["Every line must be in EUR, the invoice currency"]);
    expect(entryProblems("h1", { ...header, bankAccount: "124/0800" }, lines)[0]).toMatch(/check digit/);
  });
});

describe("VAT-register block", () => {
  const ok = { vatUnreliable: false, bankAccountPublished: true, bankAccounts: ["19-2000145399/0800"], blocked: false };

  it("finds nothing for a clean haulier paid to a published account", () => {
    expect(vatBlockers(ok, "CZ65 0800 0000 1920 0014 5399")).toEqual([]);
  });

  // Review 3, minor 4 and R3A-3.
  it("warns by the identity the haulier was approved with when today's would switch the rules off; and words the Pohoda mark", () => {
    const czech = { dic: "CZ12345678", country: "CZ" };
    const cleared = { dic: "", country: "CZ" };
    expect(ruledIdentity(cleared, czech)).toEqual(czech);
    // A seat moved abroad with the Czech VAT id kept is a Czech VAT payer by itself (Test Council S7-11): today's stands. (This line
    // used to expect the approved identity, when the seat alone decided.) A Slovak VAT id switches the rules off: the approved one is read.
    expect(ruledIdentity({ dic: "CZ12345678", country: "SK" }, czech)).toEqual({ dic: "CZ12345678", country: "SK" });
    expect(czechVatPayer({ dic: "CZ12345678", country: "SK" })).toBe(true);
    expect(ruledIdentity({ dic: "SK2020123456", country: "SK" }, czech)).toEqual(czech);
    expect(ruledIdentity(cleared, undefined)).toEqual(cleared);
    expect(ruledIdentity(czech, { dic: "DE1", country: "DE" })).toEqual(czech);
    // The DIČ cleared in the Customer Database: the entry screen still says the account is not published.
    expect(vatBlockers({ ...ok, bankAccountPublished: false }, "19-2000145399/0800", ruledIdentity(cleared, czech)).map((b) => b.problem)).toEqual(["The haulier's bank account is not published in the VAT register"]);
    expect(pohodaLine({ pohodaByHand: null }, "5.11.2026 10:00")).toBe("exported to Pohoda 5.11.2026 10:00");
    expect(pohodaLine({ pohodaByHand: { by: "Jana", reason: "doc. 41" } }, "5.11.2026 10:00")).toBe("entered in Pohoda by hand, marked by Jana 5.11.2026 10:00: “doc. 41”");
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
    // The VAT details and accounts are read-only on the haulier page: each points to where they can be changed.
    for (const b of all.slice(1)) expect(b.fix).toMatch(/Finance tab in the Customer Database/);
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
    // A German haulier paid into its own account, on its list: the register's rules ("published", "Czech") are not
    // asked, but unreliable or blocked still count.
    const own = { ...ok, bankAccountPublished: false, bankAccounts: ["DE89 3704 0044 0532 0130 00"] };
    expect(vatBlockers(own, "DE89370400440532013000", german)).toEqual([]);
    expect(vatBlockers({ ...own, blocked: true }, "DE89370400440532013000", german).map((b) => b.problem)).toEqual(["The haulier is blocked"]);
    // Test Council S7-01 (this test pinned "no account on file → nothing blocks"): an account that is not on the
    // haulier's list blocks, whoever the haulier is - abroad, or a Czech company without a VAT id.
    for (const party of [german, { dic: "", country: "CZ" }]) {
      const redirected = vatBlockers({ ...ok, bankAccounts: [] }, "DE89370400440532013000", party);
      expect(redirected.map((b) => b.problem)).toEqual(["The invoice's bank account is not one of the haulier's bank accounts on file"]);
      expect(redirected[0]!.fix).toMatch(/a manager then adds it on the haulier's Finance tab in the Customer Database/);
    }
    // A Czech company that is no VAT payer (no VAT id), paid into its account on file: "published" is not asked of it.
    // (Changed for S7-01: with no account on file this used to pass.)
    expect(vatBlockers({ ...ok, bankAccountPublished: false }, "19-2000145399/0800", { dic: "", country: "CZ" })).toEqual([]);
  });
});

describe("approve / reject", () => {
  it("lets only a manager decide an invoice that needs approval, and nobody approve a blocked one", () => {
    expect(invoiceDecisionState({ status: "NEEDS_APPROVAL", permissions: MAY }, true)).toEqual({ approve: null, reject: null });
    expect(invoiceDecisionState({ status: "NEEDS_APPROVAL", permissions: NOT_MANAGER }, false)).toEqual({ approve: "Only a manager can approve a haulier invoice", reject: "Only a manager approves or rejects a haulier invoice" });
    expect(invoiceDecisionState({ status: "BLOCKED", permissions: MAY }, true).approve).toMatch(/nobody can approve/);
    expect(invoiceDecisionState({ status: "BLOCKED", permissions: MAY }, true).reject).toBeNull();
    expect(invoiceDecisionState({ status: "APPROVED", permissions: { canApprove: false, approveRefusal: null } }, true).approve).toBe("Already decided");
  });

  // Test Council system-26: the manager who entered the invoice was offered Approve… and refused FOUR_EYES after the click.
  it("says the server's four-eyes refusal on the button, and lets the manager reject", () => {
    const four = { canApprove: false, approveRefusal: "Who entered or changed this invoice, or last changed the haulier's bank accounts, cannot approve its payment: another manager must" };
    const held = { status: "NEEDS_APPROVAL" as const, fileName: "fv.pdf", duzp: "2026-11-20", holdReasons: ["Above 50,000 CZK: a second person must approve the payment"], permissions: four };
    expect(invoiceDecisionState(held, true)).toEqual({ approve: four.approveRefusal, reject: null });
    expect(invoiceDecisionState({ ...held, permissions: MAY }, true).approve).toBeNull();
    // canApprove false without a sentence is still no Approve.
    expect(invoiceDecisionState({ ...held, permissions: { canApprove: false, approveRefusal: null } }, true).approve).not.toBeNull();
  });
});

describe("paymentState (Council Outlay 7, step 6b)", () => {
  it("lets a manager note an approved invoice as paid, and take a payment back; nobody pays an invoice not approved", () => {
    const paid = { paidOn: "2026-10-20", byName: "Jana", at: "2026-10-20T09:00:00Z", bank: null, reason: null };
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
      // Test Council S6-07: it used to say the payment "waits for it", as if nothing more were needed.
      "No DUZP: nobody can approve the payment of a VAT payer's invoice until it is entered (later with Edit… on the invoice)",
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
    expect(invoiceDecisionState({ status: "NEEDS_APPROVAL", fileName: null, permissions: MAY }, true).approve).toBe("Attach the copy of the invoice first: no payment is approved without it");
    expect(invoiceDecisionState({ status: "NEEDS_APPROVAL", fileName: "inv.pdf", permissions: MAY }, true).approve).toBeNull();
  });
});

describe("an open invoice saved again", () => {
  const inv = {
    haulierCustomerId: "h",
    invoiceNumber: "FV 1",
    issueDate: "2026-10-10",
    statedDueDate: "2026-11-09",
    dueDate: "2026-11-11",
    receivedOn: "2026-10-12",
    duzp: "2026-10-09",
    currency: "CZK" as const,
    totalNet: 100,
    vatAmount: 21,
    totalGross: 121,
    bankAccount: "19-2000145399/0800",
    lines: [{ id: "l1", target: { kind: "TRIP" as const, id: "t1", ref: "LCZ1" }, expected: 100, claimed: 0, invoiced: 100, difference: 0, currency: "CZK" as const, note: "x", price: null }],
    version: 4,
  };

  // Test Council S6-09 (a): this used to send an older invoice's entry day (in UTC) as the day received.
  it("sends no day received for an older invoice, and its due date as it is", () => {
    expect(resaveRequest({ ...inv, receivedOn: null, statedDueDate: null, dueDate: "2026-11-09" })).toMatchObject({ receivedOn: null, dueDate: "2026-11-09" });
  });

  it("sends the printed due date, the day received and the lines as they are, with a copy when attached", () => {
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

describe("a CZK invoice against an EUR price (Owl Council 3, F7)", () => {
  const header = { invoiceNumber: "FV 1", issueDate: "2026-10-10", currency: "CZK" as const, totalNet: 10040, vatAmount: 2108.4, totalGross: 12148.4, bankAccount: "19-2000145399/0800" };

  it("takes an EUR-priced trip on a CZK invoice, never a CZK price on an EUR one", () => {
    expect(convertedLine({ currency: "EUR" }, "CZK")).toBe(true);
    expect(convertedLine({ currency: "CZK" }, "EUR")).toBe(false);
    expect(entryProblems("h1", header, [{ target: target("1", 400, "EUR"), invoiced: 10040, note: "" }])).toEqual([]);
    expect(entryProblems("h1", { ...header, currency: "EUR" }, [{ target: target("1", 10040, "CZK"), invoiced: 10040, note: "" }])).toContain("Every line must be in EUR, the invoice currency");
  });

  it("leaves a converted line out of the figures it shows: the server matches it at the ČNB rate", () => {
    const s = entrySummary([{ target: target("1", 400, "EUR"), invoiced: 10040, note: "" }, { target: target("2", 500), invoiced: 500, note: "" }], { totalNet: 10540, currency: "CZK" });
    expect(s).toMatchObject({ converted: 1, expected: 500, invoiced: 10540, difference: 0, netDiffers: false, exact: false });
  });
});

describe("a credit note's draft (Owl Council 3, F4 · H4 · F7)", () => {
  const czkPayer = { currency: "CZK" as const, vatPayer: true };
  const inv = {
    lines: [
      { id: "l1", target: { kind: "TRIP" as const, id: "t1", ref: "LCZ1" }, expected: 10000, claimed: 0, invoiced: 10000, difference: 0, currency: "CZK" as const, note: "", price: null },
      { id: "l2", target: { kind: "TRIP" as const, id: "t2", ref: "LCZ2" }, expected: 800, claimed: 0, invoiced: 800, difference: 0, currency: "CZK" as const, note: "", price: null },
    ],
    creditOwed: [{ ref: "LCZ1", amount: 1500, currency: "CZK" as const }],
  };

  it("starts empty, typed from the paper, with what is owed back shown beside each trip", () => {
    const d = creditDraft(inv);
    expect(d.lines.map((l) => [l.target.ref, l.onInvoice, l.owed, l.amount])).toEqual([
      ["LCZ1", 10000, 1500, null],
      ["LCZ2", 800, 0, null],
    ]);
    expect(creditNoteProblems(d, czkPayer)).toEqual([
      "Enter the credit note's number",
      "Enter its issue date",
      "Enter its DUZP: a VAT payer's credit note is not approved without it",
      "Type what it gives back on at least one trip or delivery",
      "Enter net, VAT and gross totals",
    ]);
    // A haulier with no VAT id is no VAT payer: its credit note needs no DUZP.
    expect(creditNoteProblems(d, { currency: "CZK", vatPayer: false })).not.toContain("Enter its DUZP: a VAT payer's credit note is not approved without it");
  });

  it("is exact when every trip gives back what is owed on it and the net is their sum; never more than the invoice line", () => {
    const d = { ...creditDraft(inv), invoiceNumber: "DOB-7", issueDate: "2026-10-20", duzp: "2026-10-20", totalNet: 1500, vatAmount: 315, totalGross: 1815 };
    d.lines[0]!.amount = 1500;
    expect(creditSummary(d)).toEqual({ given: 1500, owed: 1500, netDiffers: false, exact: true });
    expect(creditNoteProblems(d, czkPayer)).toEqual([]);
    expect(creditNoteRequest(d, "2026-10-21", { fileName: "dobropis.pdf", fileBase64: "eA==" })).toEqual({
      invoiceNumber: "DOB-7",
      issueDate: "2026-10-20",
      receivedOn: "2026-10-21",
      duzp: "2026-10-20",
      totalNet: 1500,
      vatAmount: 315,
      totalGross: 1815,
      lines: [{ targetKind: "TRIP", targetId: "t1", invoiced: 1500, note: "" }],
      fileName: "dobropis.pdf",
      fileBase64: "eA==",
    });
    d.lines[1]!.amount = 900;
    expect(creditSummary(d).exact).toBe(false);
    expect(creditNoteProblems(d, czkPayer)).toContain("LCZ2: more than its line on the invoice gives");
  });

  // Test Council S6-06 for credit notes: the server takes a gross within 0.50 CZK (a cent in EUR) of net + VAT, as on an invoice.
  it("takes a CZK total rounded on the paper, as the server does", () => {
    const d = { ...creditDraft(inv), invoiceNumber: "DOB-8", issueDate: "2026-11-20", duzp: "2026-11-20", totalNet: 1234, vatAmount: 259.14, totalGross: 1493 };
    d.lines[0]!.amount = 1234;
    expect(creditNoteProblems(d, czkPayer)).toEqual([]);
    expect(creditNoteProblems({ ...d, totalGross: 1492.5 }, czkPayer)).toEqual(["Net + VAT does not give the gross total"]);
    expect(creditNoteProblems(d, { currency: "EUR", vatPayer: true })).toEqual(["Net + VAT does not give the gross total"]);
  });

  it("asks a VAT payer's DUZP, and counts a haulier not read as one", () => {
    const d = { ...creditDraft(inv), invoiceNumber: "DOB-9", issueDate: "2026-11-20", duzp: null, totalNet: 1500, vatAmount: 315, totalGross: 1815 };
    d.lines[0]!.amount = 1500;
    expect(creditNoteProblems(d, czkPayer)).toEqual(["Enter its DUZP: a VAT payer's credit note is not approved without it"]);
    expect(papersVatPayer({ dic: "CZ12345678" })).toBe(true);
    expect(papersVatPayer({ dic: " " })).toBe(false);
    expect(papersVatPayer(null)).toBe(true);
  });

  it("is called what it is", () => {
    expect(docLabel({ kind: "CREDIT_NOTE" })).toBe("Credit note");
    expect(docLabel({ kind: "INVOICE" })).toBe("Haulier invoice");
  });
});

describe("above the expected cost (Owl Council 3, F8)", () => {
  it("adds up what the lines are above, and says what was done with it", () => {
    expect(aboveExpected([{ invoiced: 10_200, expected: 10_000 }, { invoiced: 900, expected: 1_000 }, { invoiced: 50.004, expected: 50 }])).toBe(200);
    const money = (n: number, c: string) => `${n} ${c}`;
    expect(differenceDecisionText({ action: "RECHARGE", chargeCode: "waiting_time", amount: 200, currency: "CZK" }, money)).toBe("200 CZK above the expected cost recharged to the customer (Waiting time)");
    expect(differenceDecisionText({ action: "CLAIM", chargeCode: null, amount: 200, currency: "CZK" }, money)).toBe("200 CZK above the expected cost claimed back from the haulier");
  });
});

// Test Council S6-06: a Czech invoice's total rounded to whole crowns is typed as printed.
describe("a total rounded on the paper", () => {
  const rounded: EntryHeader = { ...header, totalNet: 14037.5, vatAmount: 2947.88, totalGross: 16985 };
  const lines: EntryLine[] = [{ target: target("1", 14037.5), invoiced: 14037.5, note: "" }];

  it("can be saved, and the rounding is said", () => {
    expect(entryProblems("h1", rounded, lines)).toEqual([]);
    expect(grossRounding(rounded)).toBe(-0.38);
    expect(grossRounding({ ...rounded, totalGross: null })).toBe(0);
  });

  it("is still refused beyond 0.50 CZK or a cent in EUR", () => {
    expect(entryProblems("h1", { ...rounded, totalGross: 16986 }, lines)).toEqual(["Net + VAT does not give the gross total"]);
    const eur: EntryLine[] = [{ target: target("1", 14037.5, "EUR"), invoiced: 14037.5, note: "" }];
    expect(entryProblems("h1", { ...rounded, currency: "EUR" }, eur)).toEqual(["Net + VAT does not give the gross total"]);
  });
});

// Test Council S6-Q4 (b): blind entry for the pilot.
describe("blind entry", () => {
  it("is on, and the strip never says whether the typed figures match what we expect", () => {
    expect(BLIND_ENTRY).toBe(true);
    const typed = entryHint({ converted: 0, exact: true }, true, true);
    expect(typed).toBe(entryHint({ converted: 0, exact: false }, true, true));
    expect(typed).toContain("show once it is saved");
    expect(entryHint({ converted: 0, exact: true }, false, true)).toBe("Type each amount and the net total from the invoice");
    // Switched off, the old words come back.
    expect(entryHint({ converted: 0, exact: true }, true, false)).toMatch(/^Exact match/);
    expect(entryHint({ converted: 0, exact: false }, true, false)).toMatch(/^Not an exact match/);
  });
});

// Test Council S6-07: a typing error on an open invoice is corrected, not rejected and entered again.
describe("correcting an open invoice", () => {
  const saved = {
    haulierCustomerId: "h",
    invoiceNumber: "FV 1",
    issueDate: "2026-10-10",
    statedDueDate: "2026-11-09",
    dueDate: "2026-11-11",
    receivedOn: "2026-10-12",
    duzp: null,
    currency: "CZK" as const,
    totalNet: 100,
    vatAmount: 21,
    totalGross: 121,
    bankAccount: "19-2000145399/0800",
    lines: [{ id: "l1", target: { kind: "TRIP" as const, id: "t1", ref: "LCZ1" }, expected: 100, claimed: 0, invoiced: 100, difference: 0, currency: "CZK" as const, note: "x", price: null }],
    version: 4,
  };

  it("opens as the invoice was saved, and has nothing to save until something is changed", () => {
    const d = editDraft(saved);
    expect(d).toMatchObject({ invoiceNumber: "FV 1", dueDate: "2026-11-09", receivedOn: "2026-10-12", duzp: null, lines: [{ targetId: "t1", ref: "LCZ1", invoiced: 100, note: "x" }] });
    expect(editProblems(d, saved)).toEqual(["Nothing is changed"]);
  });

  it("sends the whole invoice again with the DUZP added and a figure put right, at the version read", () => {
    const d = { ...editDraft(saved), duzp: "2026-10-09", totalNet: 110, vatAmount: 23.1, totalGross: 133.1, lines: [{ ...editDraft(saved).lines[0]!, invoiced: 110 }] };
    expect(editProblems(d, saved)).toEqual([]);
    expect(editRequest(d, saved)).toMatchObject({ invoiceNumber: "FV 1", duzp: "2026-10-09", totalNet: 110, totalGross: 133.1, version: 4, lines: [{ targetKind: "TRIP", targetId: "t1", invoiced: 110, note: "x" }] });
    expect(editProblems({ ...d, totalGross: 140 }, saved)).toEqual(["Net + VAT does not give the gross total"]);
    expect(editProblems({ ...d, lines: [{ ...d.lines[0]!, invoiced: null }] }, saved)).toEqual(["Enter the invoiced amount of every line"]);
  });

  // Test Council system-26: a credit note held for its DUZP is put right with Edit…, as an invoice is.
  it("corrects an open credit note without asking for a bank account of its own", () => {
    const note = { ...saved, kind: "CREDIT_NOTE" as const, invoiceNumber: "DOB 1", statedDueDate: null, dueDate: null, bankAccount: "" };
    const d = editDraft(note);
    expect(editProblems(d, note)).toEqual(["Nothing is changed"]);
    expect(editProblems({ ...d, duzp: "2026-10-09" }, note)).toEqual([]);
    expect(editRequest({ ...d, duzp: "2026-10-09" }, note)).toMatchObject({ invoiceNumber: "DOB 1", duzp: "2026-10-09", dueDate: null, version: 4 });
    expect(editProblems({ ...d, duzp: "2026-10-09", invoiceNumber: " " }, note)).toEqual(["Enter the credit note's number"]);
    // An invoice still needs its account.
    expect(editProblems({ ...editDraft(saved), bankAccount: "" }, saved).length).toBeGreaterThan(0);
  });

  it("keeps Approve off while a VAT payer's DUZP is missing", () => {
    const held = { status: "NEEDS_APPROVAL" as const, fileName: "inv.pdf", duzp: null, holdReasons: ["No DUZP (date of taxable supply) is entered: enter it - no payment is approved without it"], permissions: MAY };
    expect(invoiceDecisionState(held, true).approve).toMatch(/^Enter the DUZP first/);
    expect(invoiceDecisionState({ ...held, duzp: "2026-10-09", holdReasons: [] }, true).approve).toBeNull();
  });
});

// Test Council S7-16, S11-08: a CZK line against an EUR price within 1 CZK of rounding is not "above".
describe("what is above the expected cost", () => {
  it("leaves out a converted line's rounding, as the server does", () => {
    expect(aboveExpected([{ invoiced: 25_000.4, expected: 25_000, price: { currency: "EUR", expected: 1000, rate: 25 } }])).toBe(0);
    expect(aboveExpected([{ invoiced: 25_003, expected: 25_000, price: { currency: "EUR", expected: 1000, rate: 25 } }, { invoiced: 100.4, expected: 100, price: null }])).toBe(3.4);
  });
});

describe("the banner of an invoice waiting for a manager", () => {
  const line = (ref: string, invoiced: number, difference: number, price: { currency: "CZK" | "EUR"; expected: number; rate: number } | null = null) =>
    ({ id: ref, target: { kind: "TRIP" as const, id: ref, ref }, expected: invoiced - difference, claimed: 0, invoiced, difference, currency: "CZK" as const, note: "", price });

  it("says the total matches but the lines do not, never \"Not an exact match: Exact\"", () => {
    const text = approvalBannerText({ difference: 0, currency: "CZK", totalNet: 20000, lines: [line("LCZ1", 10250, 250), line("LCZ2", 9750, -250)] });
    expect(text).toMatch(/^The total matches but the lines do not: LCZ1 \+250.*CZK; LCZ2 .*250.*CZK — a manager approves it/);
    expect(text).not.toMatch(/Exact/);
  });

  it("names a net total that is not the sum of the lines; lets a converted line's rounding of 1 CZK pass", () => {
    expect(approvalBannerText({ difference: 0, currency: "CZK", totalNet: 10000, lines: [line("LCZ1", 10100, 100)] })).toMatch(/LCZ1 \+100.*; the net total is not the sum of the lines/);
    expect(approvalBannerText({ difference: 0, currency: "CZK", totalNet: 10000.6, lines: [line("LCZ1", 10000.6, 0.6, { currency: "EUR", expected: 400, rate: 25 })] })).toBe(
      "An exact match, held for a manager — approve it with a reason, or reject it.",
    );
  });

  it("gives the difference when the total is off", () => {
    expect(approvalBannerText({ difference: 250, currency: "CZK", totalNet: 10250, lines: [line("LCZ1", 10250, 250)] })).toMatch(/^Not an exact match: \+250.*CZK — a manager approves it/);
  });
});

describe("what the list comes to", () => {
  it("is with VAT per currency, a credit note taking off; on Credit owed it is what is owed back", () => {
    const inv = (over: object) => ({ kind: "INVOICE", currency: "CZK", totalGross: 1210, creditOwed: [], ...over }) as never;
    expect(listTotal([inv({}), inv({ kind: "CREDIT_NOTE", totalGross: 210 }), inv({ currency: "EUR", totalGross: 50 })], "toPay")).toEqual({ sums: [{ currency: "CZK", amount: 1000 }, { currency: "EUR", amount: 50 }], vat: "with VAT" });
    expect(listTotal([inv({ creditOwed: [{ ref: "L", amount: 900, currency: "CZK" }] })], "creditOwed")).toEqual({ sums: [{ currency: "CZK", amount: 900 }], vat: "owed back, without VAT" });
  });
});
