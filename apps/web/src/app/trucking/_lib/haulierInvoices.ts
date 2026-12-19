import { sumAmounts, type Amounts } from "@/lib/amounts";
import type { HaulierDetail } from "@/hooks/useTrucking";
import type { HaulierCreditNoteRequest, HaulierInvoice, HaulierInvoiceLine, HaulierInvoiceStatus, HaulierInvoiceView, InvoiceCandidate } from "@/hooks/useTruckingMoney";
import { bankAccountProblem, isCzechAccount, isPublishedAccount, normaliseBankAccount } from "./bankAccounts";
import type { StatusChip } from "./consignments";
import { formatMoney } from "./tariffs";
import { round2 } from "@/lib/money";
import { ErrCode, isAPIError } from "@/lib/api/client";

// Haulier invoices: matched line by line against what the trips and partner legs should cost.
// Exact match only — any difference waits for a manager. Never approved while the haulier or its
// bank account fails the VAT-register check (joint VAT liability). Tested in haulierInvoices.test.ts.

export const INVOICE_STATUS_CHIP: Record<HaulierInvoiceStatus, StatusChip> = {
  DRAFT: { label: "Draft", tone: "", hint: "Entered, not matched yet" },
  MATCHED: { label: "Matched", tone: "i", hint: "Every line matches exactly" },
  NEEDS_APPROVAL: { label: "Needs approval", tone: "a", hint: "A line or the total differs — a manager approves it with a reason, or rejects it" },
  APPROVED: { label: "Approved", tone: "g", hint: "Approved for payment; the real cost is on the jobs" },
  BLOCKED: { label: "Blocked", tone: "r", hint: "Fails the VAT-register check — cannot be approved by anyone until fixed" },
  REJECTED: { label: "Rejected", tone: "r", hint: "Rejected by a manager, with a reason" },
};

/**
 * The statuses an invoice is listed and filtered by. Draft and Matched are left out: nothing sets
 * Matched (an exact match is approved or held), and a Draft needs an invoice without lines, which
 * the form refuses. The database still allows both.
 */
export const INVOICE_STATUS_ORDER: HaulierInvoiceStatus[] = ["BLOCKED", "NEEDS_APPROVAL", "APPROVED", "REJECTED"];

/** The approved invoices the list is narrowed to besides a status (?view=); counted on the server as the statuses are. */
export const INVOICE_VIEWS: { key: HaulierInvoiceView; label: string; hint: string; /** Costly to count: its figure is there once it is open */ uncounted?: true }[] = [
  { key: "toPay", label: "To pay", hint: "Approved invoices not paid yet. Those approved before payments were noted here are left out: they may have been paid" },
  { key: "overdue", label: "Overdue", hint: "Approved, not paid, and past our due date" },
  { key: "notInPohoda", label: "Not in Pohoda", hint: "Approved, and gone to Pohoda neither in an export nor by hand" },
  { key: "creditOwed", label: "Credit owed", hint: "Approved, and the haulier still owes a credit note on it for a claim accepted later", uncounted: true },
];

/**
 * What the list comes to per currency: with VAT, a credit note taking off; on "Credit owed" what is owed back, without
 * VAT (Owl Council 4, F9). The invoices given, not only the shown page.
 */
export function listTotal(invoices: readonly HaulierInvoice[], view: HaulierInvoiceView): { sums: Amounts; vat: string } {
  const owed = view === "creditOwed";
  const sums = sumAmounts(invoices.map((i) => (owed ? i.creditOwed : [{ currency: i.currency, amount: i.kind === "CREDIT_NOTE" ? -i.totalGross : i.totalGross }])));
  return { sums, vat: owed ? "owed back, without VAT" : "with VAT" };
}

/** "9 days overdue"; "" when it is not. */
export const overdueText = (inv: Pick<HaulierInvoice, "daysOverdue">): string => (inv.daysOverdue > 0 ? `${inv.daysOverdue} day${inv.daysOverdue === 1 ? "" : "s"} overdue` : "");

export const TARGET_KIND_LABELS: Record<InvoiceCandidate["kind"], string> = { TRIP: "Trip", PARTNER_LEG: "Partner delivery" };


/** What a line is off by: invoiced − expected (expected is already net of claims); + = the haulier asks more. */
export const lineDifference = (invoiced: number | null, expected: number) => round2((invoiced ?? 0) - expected);

/** "+250 CZK" / "−100 CZK" / "Exact": the difference of a line or invoice in words. */
export function differenceText(difference: number, currency: string): string {
  const d = round2(difference);
  if (d === 0) return "Exact";
  return `${d > 0 ? "+" : ""}${formatMoney(d, currency)}`;
}

/**
 * The banner of an invoice waiting for a manager. A total that matches while the lines do not is
 * said so (as the server's match: a line off by more than its rounding - 1 CZK on a line priced in
 * EUR - or a net total that is not the sum of the lines), never "Not an exact match: Exact".
 */
export function approvalBannerText(inv: Pick<HaulierInvoice, "difference" | "currency" | "totalNet" | "lines">): string {
  const decide = "a manager approves it with a reason, or rejects it.";
  if (round2(inv.difference) !== 0) return `Not an exact match: ${differenceText(inv.difference, inv.currency)} — ${decide}`;
  const off = linesOff(inv);
  if (off.length) return `The total matches but the lines do not: ${off.join("; ")} — ${decide}`;
  return "An exact match, held for a manager — approve it with a reason, or reject it.";
}

/**
 * What keeps a matching total from being an exact match, as the server matches: each line off by more
 * than its rounding (1 CZK on a line priced in EUR), and a net total that is not the sum of the lines.
 */
function linesOff(inv: Pick<HaulierInvoice, "currency" | "totalNet" | "lines">): string[] {
  const off = inv.lines
    .filter((l) => Math.abs(round2(l.difference)) > (l.price ? 1 : 0))
    .map((l) => `${l.target.ref} ${differenceText(l.difference, l.currency)}`);
  const sum = round2(inv.lines.reduce((a, l) => a + l.invoiced, 0));
  if (round2(inv.totalNet) !== sum) off.push(`the net total is not the sum of the lines (${formatMoney(sum, inv.currency)})`);
  return off;
}

export interface EntryLine {
  target: InvoiceCandidate;
  invoiced: number | null;
  note: string;
}

export interface EntryHeader {
  invoiceNumber: string;
  issueDate: string | null;
  currency: "CZK" | "EUR";
  totalNet: number | null;
  vatAmount: number | null;
  totalGross: number | null;
  bankAccount: string;
}

/** The sum of the invoiced amounts of the lines. */
export const linesTotal = (lines: readonly EntryLine[]) => round2(lines.reduce((sum, l) => sum + (l.invoiced ?? 0), 0));

/**
 * A line priced in EUR on a CZK invoice (Owl Council 3, F7): the server turns its price into CZK at the ČNB rate of the
 * DUZP (the issue day without one) when it is saved, and matches it within 1 CZK of rounding.
 */
export const convertedLine = (target: Pick<InvoiceCandidate, "currency">, currency: EntryHeader["currency"]) => currency === "CZK" && target.currency === "EUR";

/**
 * What the entry dialog shows before saving: the difference of every line and of the whole. A line priced in EUR on a CZK
 * invoice is matched by the server at the ČNB rate (`converted` counts them): it is left out of the figures here.
 */
export function entrySummary(lines: readonly EntryLine[], header: Pick<EntryHeader, "totalNet"> & Partial<Pick<EntryHeader, "currency">>) {
  const currency = header.currency ?? "CZK";
  const own = lines.filter((l) => !convertedLine(l.target, currency));
  const converted = lines.length - own.length;
  const expected = round2(own.reduce((sum, l) => sum + l.target.expected, 0));
  const invoiced = linesTotal(lines);
  const netDiffers = header.totalNet != null && round2(header.totalNet) !== invoiced;
  const difference = round2(linesTotal(own) - expected);
  return {
    expected,
    invoiced,
    difference,
    netDiffers,
    converted,
    exact: converted === 0 && difference === 0 && !netDiffers && own.every((l) => lineDifference(l.invoiced, l.target.expected) === 0),
  };
}

/** How far a printed gross total may be off net + VAT: the rounding of a Czech invoice's total, or a cent in EUR (the server's GROSS_ROUNDING_CENTS). */
export const GROSS_ROUNDING: Record<EntryHeader["currency"], number> = { CZK: 0.5, EUR: 0.01 };

/** What the paper's total is rounded by: gross − (net + VAT); 0 while a figure is missing. */
export const grossRounding = (h: Pick<EntryHeader, "totalNet" | "vatAmount" | "totalGross">): number =>
  h.totalNet == null || h.vatAmount == null || h.totalGross == null ? 0 : round2(h.totalGross - h.totalNet - h.vatAmount);

/**
 * Blind entry (Test Council S6-Q4 (b)): while an invoice is typed, the screen does not show what we expect
 * to pay nor the live difference - a hurried user could type the expected figure, and below 50,000 CZK such an invoice
 * approves itself with nobody comparing the copy. Expected and the differences are shown once it is saved. Set to false
 * to show them during entry again.
 */
export const BLIND_ENTRY = true;

/** What the strip under the lines says while an invoice is typed. */
export function entryHint(s: { converted: number; exact: boolean }, typedAll: boolean, blind: boolean = BLIND_ENTRY): string {
  if (!typedAll) return "Type each amount and the net total from the invoice";
  if (blind) return "Typed from the paper. What we expect and any difference show once it is saved: an exact match approves itself, anything else waits for a manager";
  if (s.converted) return `${s.converted === 1 ? "A line is" : `${s.converted} lines are`} priced in EUR: matched at the ČNB rate of the DUZP when saved (within 1 CZK of rounding)`;
  return s.exact ? "Exact match — approved by itself once saved, unless something below holds it or the haulier is blocked" : "Not an exact match — it will wait for a manager's approval with a reason";
}

/** Why an invoice cannot be saved yet, one line per problem. */
export function entryProblems(haulierCustomerId: string | null, header: EntryHeader, lines: readonly EntryLine[]): string[] {
  const out: string[] = [];
  if (!haulierCustomerId) out.push("Choose the haulier");
  if (!header.invoiceNumber.trim()) out.push("Enter the invoice number");
  if (!header.issueDate) out.push("Enter the issue date");
  if (!lines.length) out.push("Tick at least one trip or partner delivery");
  if (lines.some((l) => l.invoiced == null)) out.push("Enter the invoiced amount of every line");
  // An EUR price may go on a CZK invoice (turned into CZK at the ČNB rate of the DUZP); a CZK price never on an EUR one.
  if (lines.some((l) => l.target.currency !== header.currency && !convertedLine(l.target, header.currency))) {
    out.push(`Every line must be in ${header.currency}, the invoice currency`);
  }
  if (header.totalNet == null || header.vatAmount == null || header.totalGross == null) out.push("Enter net, VAT and gross totals");
  // A total rounded on the paper (to whole crowns; a cent in EUR) is typed as printed (Test Council S6-06), as the server takes it.
  else if (Math.abs(grossRounding(header)) > GROSS_ROUNDING[header.currency]) out.push("Net + VAT does not give the gross total");
  const bank = bankAccountProblem(header.bankAccount);
  if (bank) out.push(bank);
  return out;
}

type ProfileChecks = Pick<HaulierDetail["profile"], "vatUnreliable" | "bankAccountPublished" | "bankAccounts" | "blocked">;

/** The haulier's VAT id and country, as the Customer Database has them. */
export interface VatIdentity {
  dic: string;
  country: string;
}

/**
 * A Czech VAT payer, as the server reads it (czechVatPayer): a VAT id of a Czech company; nothing known at all
 * counts as one (the strict reading). The account rules of the VAT register apply to it only.
 */
export function czechVatPayer(party: VatIdentity | null | undefined): boolean {
  if (!party || (!party.dic.trim() && !party.country.trim())) return true;
  const dic = party.dic.trim().toUpperCase();
  if (!dic) return false;
  // The VAT id's own prefix first: a company from abroad registered for Czech VAT (CZ…) is a Czech VAT payer (Test Council S7-11).
  const prefix = /^[A-Z]{2}/.test(dic) ? dic.slice(0, 2) : "";
  return (prefix || party.country.trim().toUpperCase() || "CZ").slice(0, 2) === "CZ";
}

/**
 * The haulier's VAT id and country as the server's rules read them (stricterIdentity; Test Council S7-03): today's,
 * or - when those would switch the VAT register's rules off - the ones a manager approved the haulier with.
 */
export function ruledIdentity(today: VatIdentity, approved: VatIdentity | null | undefined): VatIdentity {
  return approved && czechVatPayer(approved) && !czechVatPayer(today) ? approved : today;
}

/** "exported to Pohoda 5.11.2026 10:00", or who entered it there by hand and why (Review 3 R3A-3). */
export function pohodaLine(inv: { pohodaByHand: { by: string; reason: string } | null }, when: string): string {
  return inv.pohodaByHand ? `entered in Pohoda by hand, marked by ${inv.pohodaByHand.by} ${when}${inv.pohodaByHand.reason ? `: “${inv.pohodaByHand.reason}”` : ""}` : `exported to Pohoda ${when}`;
}

/**
 * What would block this invoice with this haulier, before it is saved (the server decides): the same
 * checks as BLOCKED, each with how to fix it. A Czech VAT payer (`party`) is paid only into a Czech
 * account published in the VAT register; a haulier abroad, or one that is no VAT payer, is not in the
 * register - but its invoice's account must still be one on its list (Test Council S7-01: an account only
 * the invoice names is how a redirected invoice gets paid).
 */
export function vatBlockers(profile: ProfileChecks, bankAccount: string, party?: VatIdentity | null): { problem: string; fix: string }[] {
  const out: { problem: string; fix: string }[] = [];
  if (profile.blocked) out.push({ problem: "The haulier is blocked", fix: "A manager unblocks it on the haulier page once the reason is cleared" });
  if (profile.vatUnreliable) {
    out.push({
      problem: "The haulier is an unreliable VAT payer",
      fix: "Check the VAT register; switch “Unreliable VAT payer” off in the haulier's VAT register card only when it is no longer listed",
    });
  }
  if (!czechVatPayer(party)) {
    if (bankAccount.trim() && !isPublishedAccount(bankAccount, profile.bankAccounts)) {
      out.push({
        problem: "The invoice's bank account is not one of the haulier's bank accounts on file",
        fix: "Confirm the account with the haulier on a phone number we already have; a manager then adds it to the bank accounts on the haulier page",
      });
    }
    return out;
  }
  if (bankAccount.trim() && !isCzechAccount(bankAccount)) {
    out.push({
      problem: "The invoice's bank account is not a Czech account",
      fix: "Ask the haulier for an invoice to its Czech account published in the VAT register. If it is no Czech VAT payer, a manager corrects its VAT id and country in the Customer Database and approves the haulier again",
    });
    return out;
  }
  if (!profile.bankAccountPublished) {
    out.push({
      problem: "The haulier's bank account is not published in the VAT register",
      fix: "Check the VAT register; switch on “Bank account published” in the VAT register card when it is",
    });
  }
  if (bankAccount.trim() && !isPublishedAccount(bankAccount, profile.bankAccounts)) {
    out.push({
      problem: "The invoice's bank account is not one of the haulier's published accounts",
      fix: "If the VAT register lists it, add it to “Published bank accounts” on the haulier page; otherwise ask the haulier for an invoice to a published account",
    });
  }
  return out;
}

/**
 * What the Approve dialog says of the invoice: how far it is off, that only the total matches (lines
 * off, whatever else held it), or why an exact match waits for a manager (never "differs by Exact"),
 * then what approving does.
 */
export function approveHint(invoice: Pick<HaulierInvoice, "difference" | "currency" | "holdReasons" | "totalNet" | "lines"> & Partial<Pick<HaulierInvoice, "kind">>): string {
  // A credit note lowers the jobs' real cost; it has no expected cost to differ from (approveCredit, TRC-2223).
  if (invoice.kind === "CREDIT_NOTE") return "Approving takes the credited amounts off the jobs' real cost; your name, the time and the reason are kept.";
  const effect = "Approving puts the invoiced amounts on the jobs as their real cost; your name, the time and the reason are kept.";
  if (round2(invoice.difference) !== 0) return `The invoice differs from the expected cost by ${differenceText(invoice.difference, invoice.currency)}. ${effect}`;
  if (linesOff(invoice).length) return `The invoice's total matches the expected cost, but not line by line. ${effect}`;
  const reasons = invoice.holdReasons.length ? `, for the ${invoice.holdReasons.length === 1 ? "reason" : "reasons"} shown on the invoice` : "";
  return `The invoice matches the expected cost exactly but was held for a manager${reasons}. ${effect}`;
}

/** Held for its DUZP: the server read the haulier as a VAT payer and found no DUZP on the document. */
export const heldForDuzp = (inv: { holdReasons?: readonly string[] }) => (inv.holdReasons ?? []).some((h) => h.startsWith("No DUZP"));

/**
 * A VAT payer as the server reads a document's papers (its paperHolds): the haulier has a VAT id. Not read at all counts
 * as one, as on the server - the strict reading.
 */
export const papersVatPayer = (party: { dic: string } | null | undefined): boolean => (party ? !!party.dic.trim() : true);

/**
 * Who may approve or reject an invoice now, and why not. What the document itself lacks comes first (its copy, its DUZP,
 * its block); then the server's word on the reader (`permissions`): not a manager, or four eyes - who entered or saved it,
 * who last changed the haulier's bank accounts, who gave up a claim on its trips - in the API's own sentence.
 */
export function invoiceDecisionState(
  invoice: Pick<HaulierInvoice, "status" | "permissions"> & { fileName?: string | null; duzp?: string | null; holdReasons?: readonly string[] },
  manager: boolean,
): { approve: string | null; reject: string | null } {
  const notManager = "Only a manager approves or rejects a haulier invoice";
  // No payment is approved without the invoice's copy (Owl Council 3, F7): attach it first.
  if (invoice.fileName === null && invoice.status === "NEEDS_APPROVAL") return { approve: "Attach the copy of the invoice first: no payment is approved without it", reject: manager ? null : notManager };
  // A VAT payer's invoice without its DUZP is refused by the server: said on the button, not after the click (Test Council S6-07).
  if (invoice.status === "NEEDS_APPROVAL" && !invoice.duzp && heldForDuzp(invoice)) {
    return { approve: "Enter the DUZP first (Edit…): no payment of a VAT payer's invoice is approved without it", reject: manager ? null : notManager };
  }
  if (invoice.status === "BLOCKED") return { approve: "Blocked — fix the reasons below first; nobody can approve it until then", reject: manager ? null : notManager };
  if (invoice.status === "APPROVED" || invoice.status === "REJECTED") return { approve: "Already decided", reject: "Already decided" };
  if (invoice.status !== "NEEDS_APPROVAL") return { approve: "Nothing to approve — it matches exactly or is not matched yet", reject: manager ? null : notManager };
  const reject = manager ? null : notManager;
  // The server's sentence; without one (it always gives one with canApprove false on an open invoice) only what is known.
  if (!invoice.permissions.canApprove || invoice.permissions.approveRefusal) return { approve: invoice.permissions.approveRefusal ?? "The server does not offer you its approval now", reject };
  return { approve: null, reject };
}

/** Whether the invoice can be noted as paid, or its payment taken back, and why not (Council Outlay 7, step 6b). */
export function paymentState(invoice: Pick<HaulierInvoice, "status" | "payment">, manager: boolean): { pay: string | null; unpay: string | null } {
  const notManager = "Only a manager notes a haulier invoice as paid";
  if (invoice.payment) return { pay: "Already paid", unpay: manager ? null : notManager };
  if (invoice.status !== "APPROVED") return { pay: "Only an approved invoice is paid", unpay: "Not paid" };
  return { pay: manager ? null : notManager, unpay: "Not paid" };
}

/**
 * Why the server refused to note the payment on the day chosen (its details' payReasons: the VAT register
 * check, the haulier's VAT status or account on that day); null when it refused for something else.
 */
export function payReasonsOf(err: unknown): string[] | null {
  if (!isAPIError(err) || err.code !== ErrCode.FailedPrecondition) return null;
  const reasons: unknown = err.details?.payReasons;
  return Array.isArray(reasons) && reasons.length && reasons.every((r) => typeof r === "string") ? (reasons as string[]) : null;
}

/** What Mark paid still lacks: while something is against paying, why it was paid all the same. */
export const payReasonProblem = (reasons: readonly string[], reason: string): string | null =>
  reasons.length && !reason.trim() ? "Say why it was paid all the same" : null;

export const haulierInvoiceHref = (id: string) => `/trucking/haulier-invoices/${id}`;

/** The haulier page at its VAT register card, where the block reasons are fixed. */
export const haulierVatCardHref = (customerId: string) => `/trucking/hauliers/${customerId}#vat-register`;

// ---- the invoice's own papers (Owl Council 3, step 3 part 2: D16, F7, D12) ---------------------

/** Above this gross total in CZK a second person approves the payment, an exact match too (the server's SECOND_PERSON_ABOVE_CZK). */
export const SECOND_PERSON_ABOVE_CZK = 50_000;

/**
 * What will keep the invoice from approving itself on its own papers, said before it is saved (the
 * server decides): no copy, no DUZP on a VAT payer's invoice, above 50,000 CZK (an EUR one is counted
 * by the server at the ČNB rate).
 */
export function paperWarnings(p: { hasFile: boolean; duzp: string | null; dic: string; currency: "CZK" | "EUR"; totalGross: number | null }): string[] {
  const out: string[] = [];
  if (!p.hasFile) out.push("No copy attached: the payment waits, and nobody can approve it until the copy is attached");
  if (p.dic.trim() && !p.duzp) out.push("No DUZP: nobody can approve the payment of a VAT payer's invoice until it is entered (later with Edit… on the invoice)");
  if (p.currency === "CZK" && p.totalGross != null && round2(p.totalGross) > SECOND_PERSON_ABOVE_CZK) {
    out.push(`Above ${SECOND_PERSON_ABOVE_CZK.toLocaleString("en-US")} CZK: a second person approves the payment`);
  }
  return out;
}

/** The day we pay by: the day we received the invoice plus the haulier's agreed payment days; null when either is not known. */
export function ourDueDay(receivedOn: string | null, paymentDays: number | null | undefined): string | null {
  if (!receivedOn || typeof paymentDays !== "number" || !Number.isInteger(paymentDays) || paymentDays < 0) return null;
  const d = new Date(`${receivedOn}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + paymentDays);
  return d.toISOString().slice(0, 10);
}

/**
 * An open invoice saved again as it is (Owl Council 3, step 3): with its copy attached now, or to be
 * worked out again once a POD was checked - it then approves itself when nothing holds it. The due date
 * sent is the one printed on the invoice; the day received is kept. An older invoice has no day received:
 * none is sent and its due date - the printed one then - goes back as it is, so the save neither moves
 * the due date nor is refused as "received before its issue date" (Test Council S6-09 (a)).
 */
export function resaveRequest(
  inv: Pick<
    HaulierInvoice,
    | "haulierCustomerId" | "invoiceNumber" | "issueDate" | "statedDueDate" | "dueDate" | "receivedOn" | "duzp" | "currency" | "totalNet" | "vatAmount" | "totalGross" | "bankAccount" | "lines" | "version"
  >,
  file?: { fileName: string; fileBase64: string },
) {
  return {
    haulierCustomerId: inv.haulierCustomerId,
    invoiceNumber: inv.invoiceNumber,
    issueDate: inv.issueDate,
    dueDate: inv.statedDueDate ?? (inv.receivedOn ? null : inv.dueDate),
    receivedOn: inv.receivedOn ?? null,
    duzp: inv.duzp,
    currency: inv.currency,
    totalNet: inv.totalNet,
    vatAmount: inv.vatAmount,
    totalGross: inv.totalGross,
    bankAccount: inv.bankAccount,
    lines: inv.lines.map((l) => ({ targetKind: l.target.kind, targetId: l.target.id, invoiced: l.invoiced, note: l.note })),
    version: inv.version,
    ...(file ?? {}),
  };
}

/** Whether an open invoice can be saved again (copy attached or checked again), and why not. */
export const resaveState = (inv: Pick<HaulierInvoice, "status">): string | null =>
  inv.status === "DRAFT" || inv.status === "NEEDS_APPROVAL" || inv.status === "BLOCKED" ? null : "Only an open invoice is saved again";

// ---- correcting an open invoice (Test Council S6-07) --------------------------------------------

/** An open invoice as it is corrected: the same trips, every figure, day and the account as typed again from the paper. */
export interface EditDraft {
  invoiceNumber: string;
  issueDate: string | null;
  /** As printed on the invoice */
  dueDate: string | null;
  receivedOn: string | null;
  duzp: string | null;
  totalNet: number | null;
  vatAmount: number | null;
  totalGross: number | null;
  bankAccount: string;
  lines: { targetKind: HaulierInvoiceLine["target"]["kind"]; targetId: string; ref: string; invoiced: number | null; note: string }[];
}

type Editable = Pick<
  HaulierInvoice,
  "haulierCustomerId" | "invoiceNumber" | "issueDate" | "statedDueDate" | "dueDate" | "receivedOn" | "duzp" | "currency" | "totalNet" | "vatAmount" | "totalGross" | "bankAccount" | "lines" | "version"
> &
  Partial<Pick<HaulierInvoice, "kind">>;

/** The correction dialog as it opens: the invoice as saved. */
export function editDraft(inv: Editable): EditDraft {
  return {
    invoiceNumber: inv.invoiceNumber,
    issueDate: inv.issueDate,
    dueDate: inv.statedDueDate ?? (inv.receivedOn ? null : inv.dueDate),
    receivedOn: inv.receivedOn ?? null,
    duzp: inv.duzp,
    totalNet: inv.totalNet,
    vatAmount: inv.vatAmount,
    totalGross: inv.totalGross,
    bankAccount: inv.bankAccount,
    lines: inv.lines.map((l) => ({ targetKind: l.target.kind, targetId: l.target.id, ref: l.target.ref, invoiced: l.invoiced, note: l.note })),
  };
}

/**
 * Why a correction cannot be saved yet, one line per problem; "Nothing is changed" while it is the document as saved. A
 * credit note has no bank account of its own: the server keeps its invoice's (saveCredit), so none is checked.
 */
export function editProblems(d: EditDraft, inv: Editable): string[] {
  const out: string[] = [];
  const credit = inv.kind === "CREDIT_NOTE";
  if (!d.invoiceNumber.trim()) out.push(credit ? "Enter the credit note's number" : "Enter the invoice number");
  if (!d.issueDate) out.push("Enter the issue date");
  if (d.lines.some((l) => l.invoiced == null)) out.push(credit ? "Enter what it gives back on every line" : "Enter the invoiced amount of every line");
  if (d.totalNet == null || d.vatAmount == null || d.totalGross == null) out.push("Enter net, VAT and gross totals");
  else if (Math.abs(grossRounding(d)) > GROSS_ROUNDING[inv.currency]) out.push("Net + VAT does not give the gross total");
  const bank = credit ? null : bankAccountProblem(d.bankAccount);
  if (bank) out.push(bank);
  if (!out.length && JSON.stringify(editRequest(d, inv)) === JSON.stringify(resaveRequest(inv))) out.push("Nothing is changed");
  return out;
}

/** The corrected invoice as it is sent: the whole invoice again, with the version read. */
export function editRequest(d: EditDraft, inv: Editable) {
  return {
    ...resaveRequest(inv),
    invoiceNumber: d.invoiceNumber.trim(),
    issueDate: d.issueDate ?? inv.issueDate,
    dueDate: d.dueDate,
    receivedOn: d.receivedOn,
    duzp: d.duzp,
    totalNet: d.totalNet ?? 0,
    vatAmount: d.vatAmount ?? 0,
    totalGross: d.totalGross ?? 0,
    bankAccount: normaliseBankAccount(d.bankAccount),
    lines: d.lines.map((l) => ({ targetKind: l.targetKind, targetId: l.targetId, invoiced: l.invoiced ?? 0, note: l.note.trim() })),
  };
}

// ---- credit notes (Owl Council 3, F4 · H4 · F7) ------------------------------------------------

/** What the page calls the document: a credit note, or the haulier's invoice. */
export const docLabel = (inv: Pick<HaulierInvoice, "kind">) => (inv.kind === "CREDIT_NOTE" ? "Credit note" : "Haulier invoice");

/** One trip or delivery of the invoice in the credit note's draft: what it may give back on, typed from the paper. */
export interface CreditDraftLine {
  target: HaulierInvoiceLine["target"];
  /** The invoice line's amount: never given back beyond it (less what other credit notes gave - the server checks) */
  onInvoice: number;
  /** Owed back on it for claims accepted since the approval: the credit note that gives exactly this is approved by itself */
  owed: number;
  amount: number | null;
  note: string;
}

export interface CreditDraft {
  invoiceNumber: string;
  issueDate: string | null;
  duzp: string | null;
  totalNet: number | null;
  vatAmount: number | null;
  totalGross: number | null;
  lines: CreditDraftLine[];
}

/**
 * A credit note's draft against an approved invoice: each of its trips or deliveries, with what is owed back on it shown
 * beside it - the amounts start empty and are typed from the credit note's paper, as an invoice's are (Owl Council 3, H2).
 */
export function creditDraft(inv: Pick<HaulierInvoice, "lines" | "creditOwed">): CreditDraft {
  const owedOf = new Map(inv.creditOwed.map((c) => [c.ref, c.amount]));
  return {
    invoiceNumber: "",
    issueDate: null,
    duzp: null,
    totalNet: null,
    vatAmount: null,
    totalGross: null,
    lines: inv.lines.map((l) => ({ target: l.target, onInvoice: l.invoiced, owed: owedOf.get(l.target.ref) ?? 0, amount: null, note: "" })),
  };
}

/** The lines the credit note gives back on: those with an amount above 0. */
const givenLines = (d: CreditDraft) => d.lines.filter((l) => l.amount != null && l.amount > 0);

/** What the draft gives back against what is owed: exact when every line gives back what is owed on it and the net is their sum. */
export function creditSummary(d: CreditDraft) {
  const given = round2(givenLines(d).reduce((sum, l) => sum + (l.amount ?? 0), 0));
  const owed = round2(d.lines.reduce((sum, l) => sum + l.owed, 0));
  const netDiffers = d.totalNet != null && round2(d.totalNet) !== given;
  const exact = given > 0 && !netDiffers && d.lines.every((l) => round2(l.amount ?? 0) === round2(l.owed));
  return { given, owed, netDiffers, exact };
}

/**
 * Why the credit note cannot be saved yet, one line per problem. `currency`: its invoice's. `vatPayer` (papersVatPayer):
 * a VAT payer's credit note without its DUZP would be held, and nobody could approve it until the DUZP is entered.
 */
export function creditNoteProblems(d: CreditDraft, doc: { currency: EntryHeader["currency"]; vatPayer: boolean }): string[] {
  const out: string[] = [];
  if (!d.invoiceNumber.trim()) out.push("Enter the credit note's number");
  if (!d.issueDate) out.push("Enter its issue date");
  if (doc.vatPayer && !d.duzp) out.push("Enter its DUZP: a VAT payer's credit note is not approved without it");
  const given = givenLines(d);
  if (!given.length) out.push("Type what it gives back on at least one trip or delivery");
  for (const l of given) if (round2(l.amount!) > round2(l.onInvoice)) out.push(`${l.target.ref}: more than its line on the invoice gives`);
  if (d.totalNet == null || d.vatAmount == null || d.totalGross == null) out.push("Enter net, VAT and gross totals");
  // A total rounded on the paper is typed as printed, as on an invoice: the server takes it within the same rounding.
  else if (Math.abs(grossRounding(d)) > GROSS_ROUNDING[doc.currency]) out.push("Net + VAT does not give the gross total");
  return out;
}

/** The request of a draft: only the lines it gives back on, with its copy when attached. */
export function creditNoteRequest(d: CreditDraft, receivedOn: string, file?: { fileName: string; fileBase64: string }): HaulierCreditNoteRequest {
  return {
    invoiceNumber: d.invoiceNumber.trim(),
    issueDate: d.issueDate!,
    receivedOn,
    duzp: d.duzp,
    totalNet: d.totalNet!,
    vatAmount: d.vatAmount!,
    totalGross: d.totalGross!,
    lines: givenLines(d).map((l) => ({ targetKind: l.target.kind, targetId: l.target.id, invoiced: l.amount!, note: l.note.trim() })),
    ...(file ? { fileName: file.fileName, fileBase64: file.fileBase64 } : {}),
  };
}

// ---- above the expected cost (Owl Council 3, F8) ------------------------------------------------------

export type DifferenceAction = "RECHARGE" | "CLAIM" | "ABSORB";

export const DIFFERENCE_ACTION_TEXT: Record<DifferenceAction, string> = {
  RECHARGE: "Recharge to the customer",
  CLAIM: "Claim it back from the haulier",
  ABSORB: "Absorb it",
};

/** The road charge codes a recharge may go under, as the server takes them. */
export const RECHARGE_CODE_OPTIONS: { value: string; label: string }[] = [
  { value: "road_freight", label: "Basic freight" },
  { value: "road_fuel", label: "Fuel surcharge" },
  { value: "road_toll", label: "Road toll" },
  { value: "waiting_time", label: "Waiting time" },
  { value: "road_dangerous_goods", label: "Dangerous goods (ADR)" },
  { value: "redelivery", label: "Redelivery" },
  { value: "tail_lift", label: "Tail lift" },
  { value: "remote_area", label: "Remote area" },
];

/**
 * Said under "Recharge to the customer" (Test Council S11-09): the dialog knows only the amount, not whether the job's
 * customer already pays for the same waiting or redelivery through the consignment's exception ("Charge the customer").
 */
export const RECHARGE_TWICE_WARNING =
  "Look at the consignment's Exceptions and the job's Costs first: when the customer is already charged for this waiting, redelivery or extra there, a recharge bills it twice — absorb the difference, or claim it back, instead.";

/**
 * How much the invoice's lines are above their expected cost in all (cent noise ignored). A CZK line against an EUR
 * price (it has a `price`) within 1 CZK of rounding is not above, as the server reads it (Test Council S7-16, S11-08).
 */
export function aboveExpected(lines: readonly { invoiced: number; expected: number; price?: unknown }[]): number {
  const sum = lines.reduce((n, l) => {
    const above = Math.round((l.invoiced - l.expected) * 100) / 100;
    return above >= 0.01 && !(l.price && above <= 1) ? n + above : n;
  }, 0);
  return Math.round(sum * 100) / 100;
}

/** "Recharged to the customer as waiting_time" — what was done with it on approval. */
export function differenceDecisionText(d: { action: DifferenceAction; chargeCode: string | null; amount: number; currency: string }, money: (n: number, c: string) => string): string {
  const what = d.action === "RECHARGE" ? `recharged to the customer (${RECHARGE_CODE_OPTIONS.find((o) => o.value === d.chargeCode)?.label ?? d.chargeCode})` : d.action === "CLAIM" ? "claimed back from the haulier" : "absorbed";
  return `${money(d.amount, d.currency)} above the expected cost ${what}`;
}
