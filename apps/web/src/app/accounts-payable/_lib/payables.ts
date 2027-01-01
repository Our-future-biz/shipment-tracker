import type { interfaces } from "@/lib/api/client";
import type { PillTone } from "@/components/Pill";
import { chargeLabel } from "@/lib/chargeCodes";
import { csvNumber } from "@/lib/csv";
import { fold } from "@/lib/fold";
import { fmtMoney, formatAmount, round2 } from "@/lib/money";
import type { Amounts } from "@/lib/amounts";
import type { CheckDef } from "@/lib/tableModel";
import { formatDate } from "@/lib/date";
import { statusLabel } from "@/lib/shipmentStatus";
import { INVOICE_STATUS_CHIP } from "@/app/trucking/_lib/haulierInvoices";
// A haulier invoice opens in Trucking, where approving and paying it stay (D17).
export { haulierInvoiceHref } from "@/app/trucking/_lib/haulierInvoices";
import type { HaulierInvoiceStatus } from "@/hooks/useTruckingMoney";

// Finance → Accounts Payable (Council Outlay 9, D1–D20 as the chair recommended, 17 Nov 2026): what the page
// shows of a supplier invoice, which tab it is in, what it may be done to and how it is exported - kept pure so
// it can be tested on its own. The server decides every action again; these rules only keep the page from
// offering what it would refuse.

export type PayableInvoice = interfaces.PayableInvoiceItem;
export type PayableHaulier = interfaces.PayableHaulierItem;
export type PayableExpected = interfaces.PayableExpectedItem;
export type PayableMark = interfaces.PayableMarkItem;

/** A row of the invoices table: one supplier invoice (D1), or a haulier invoice from Trucking, read-only (D17). */
export type PayableRow = { source: "ap"; key: string; invoice: PayableInvoice } | { source: "haulier"; key: string; haulier: PayableHaulier };

export type HaulierBlockStatus = interfaces.PayablesResponse["haulier"]["status"];

/** Trucking's haulier invoices and its rows in Expected could not be read just now: left out of the lists, said on every tab. */
export const HAULIER_UNAVAILABLE =
  "Trucking's haulier invoices could not be read just now, and its haulier rows in Expected may be left out too: they are missing from these lists. Open the page again in a moment.";

/** What the page leaves out when the suppliers' data or the claims could not be read: never as if there were none. */
export function unreadText(factsRead: boolean, claimsRead: boolean): string {
  const facts = "The suppliers' data could not be read just now: due days from payment terms, what is overdue by them and the warnings about the supplier are missing.";
  const claims = "The cost claims could not be read just now: an invoice whose payment a claim holds is not marked.";
  return [!factsRead && facts, !claimsRead && claims].filter(Boolean).join(" ");
}

/** What the line under the list says of Trucking's haulier invoices, by what the server could read of them. */
export function haulierBlockHint(status: HaulierBlockStatus): string {
  if (status === "included") return "Haulier invoices from Trucking are listed with their own status and amount with VAT, and never added to the totals; they are approved and paid in Trucking.";
  return HAULIER_UNAVAILABLE;
}

export const apRow = (invoice: PayableInvoice): PayableRow => ({ source: "ap", key: `ap:${invoice.id}`, invoice });
export const haulierRow = (haulier: PayableHaulier): PayableRow => ({ source: "haulier", key: `h:${haulier.id}`, haulier });

/**
 * The table's rows, newest first: supplier invoices in the server's order (newest booked first), haulier invoices
 * placed among them by their issue day, the closest Trucking has to a booked day.
 */
export function mergeRows(invoices: readonly PayableInvoice[], hauliers: readonly PayableHaulier[]): PayableRow[] {
  const rows = invoices.map(apRow);
  if (!hauliers.length) return rows;
  const dayOf = (r: PayableRow) => (r.source === "ap" ? r.invoice.bookedOn : (r.haulier.issueDate ?? r.haulier.dueDate ?? ""));
  // A stable sort keeps the server's order among invoices of one day.
  return [...rows, ...hauliers.map(haulierRow)].sort((a, b) => dayOf(b).localeCompare(dayOf(a)));
}

// ── Tabs ──

export type PayableTab = "all" | "to_pay" | "overdue" | "to_approve" | "refused" | "claimed" | "paid" | "expected";

export const PAYABLE_TABS: { key: PayableTab; label: string; count: keyof interfaces.PayableCounts; dividerBefore?: boolean }[] = [
  { key: "all", label: "All", count: "all" },
  { key: "to_pay", label: "To pay", count: "toPay", dividerBefore: true },
  { key: "overdue", label: "Overdue", count: "overdue" },
  { key: "to_approve", label: "To approve", count: "toApprove" },
  { key: "refused", label: "Refused", count: "refused" },
  { key: "claimed", label: "Claimed", count: "claimed" },
  { key: "paid", label: "Paid", count: "paid" },
  // Not invoices: estimates still waiting for one, the month-end accrual list.
  { key: "expected", label: "Expected", count: "expected", dividerBefore: true },
];

export const isPayableTab = (v: string | null): v is PayableTab => PAYABLE_TABS.some((t) => t.key === v);

/**
 * Whether a row belongs in a tab, as the server counts them (services/supplierInvoice payables). To pay: approved,
 * not paid, an invoice (a credit note is not paid out). Overdue: past its due day (the server gives 0 once paid or
 * refused). Claimed: an open claim holding a payment still to come, so neither a paid nor a refused one (their mark
 * stays). Haulier invoices only in All, To pay, Overdue and Paid: approval, refusal and claims stay in Trucking (D17).
 */
export function inTab(row: PayableRow, tab: PayableTab): boolean {
  if (tab === "all") return true;
  if (row.source === "haulier") {
    const h = row.haulier;
    // A haulier credit note is not paid out: never To pay or Overdue, as a supplier one. Nor is an invoice from before
    // payments were noted in Trucking: it may have been paid. The same counts as Trucking's own To pay and Overdue.
    if (tab === "to_pay") return h.status === "APPROVED" && !h.paidOn && h.kind === "INVOICE" && h.paymentTracked;
    if (tab === "overdue") return h.daysOverdue > 0 && h.kind === "INVOICE";
    if (tab === "paid") return !!h.paidOn;
    return false;
  }
  const i = row.invoice;
  switch (tab) {
    case "to_pay":
      return i.status === "approved" && !i.paidOn && i.kind === "invoice";
    case "overdue":
      return i.daysOverdue > 0;
    case "to_approve":
      return i.status === "booked";
    case "refused":
      return i.status === "refused";
    case "claimed":
      return i.claimed && i.status !== "refused" && !i.paidOn;
    case "paid":
      return !!i.paidOn;
    default:
      return false;
  }
}

/** A tab's count: the server's for supplier invoices, and the haulier invoices the tab lists beside them. */
export function tabCount(tab: PayableTab, counts: interfaces.PayableCounts, hauliers: readonly PayableHaulier[]): number {
  const own = counts[PAYABLE_TABS.find((t) => t.key === tab)!.count];
  if (tab === "expected") return own;
  return own + hauliers.filter((h) => inTab(haulierRow(h), tab)).length;
}

/** "1 estimate", "1,000 estimates". */
export const counted = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** Under Due this week: its figure is the supplier invoices' alone, so Trucking's to pay by then are said apart. */
export function dueWeekHint(data: Pick<interfaces.PayablesResponse, "dueThisWeekTrucking" | "haulier">): string {
  if (data.haulier.status !== "included") return "due in the next 7 days · Trucking's not read";
  return `due in the next 7 days${data.dueThisWeekTrucking > 0 ? ` · + ${data.dueThisWeekTrucking} from Trucking` : ""}`;
}

/**
 * What stands under the To pay and Overdue tiles. Their figures count as the pills do, Trucking's haulier invoices
 * among them; the sums are the supplier invoices' alone (D17), so the haulier ones are said apart, never "none overdue"
 * beside a pill that counts one (Council Outlay 16, F7). A sum with an estimate at the ČNB rate in it says so.
 */
export function payableTileHints(counts: interfaces.PayableCounts, totals: Pick<interfaces.PayablesResponse["totals"], "toPay" | "overdue">, haulier: Pick<interfaces.PayablesResponse["haulier"], "status" | "invoices">): { toPay: string; overdue: string } {
  const unread = haulier.status !== "included";
  const inTrucking = (tab: PayableTab) => (unread ? 0 : haulier.invoices.filter((h) => inTab(haulierRow(h), tab)).length);
  const [toPay, late] = [inTrucking("to_pay"), inTrucking("overdue")];
  const join = (...parts: (string | false)[]) => parts.filter(Boolean).join(" · ");
  const notRead = unread && "Trucking's not read";
  return {
    toPay: join(`${counts.toPay} approved${toPay > 0 ? ` + ${toPay} from Trucking` : ""}`, "with VAT where known", totals.toPay.some((a) => a.estimated) && "partly an estimate at the ČNB rate", toPay > 0 && "Trucking's not in this sum", notRead),
    overdue: join(...totals.overdue.map((a) => `${formatAmount(a.amount, a.currency)}${a.estimated ? " (an estimate at the ČNB rate in it)" : ""}`), late > 0 && `${late} from Trucking`, counts.overdue + late === 0 && !unread && "none overdue", notRead),
  };
}

// ── Status and marks ──

export interface Chip {
  label: string;
  tone: PillTone;
  tip: string;
}

/**
 * The status in the user's words (D3): Booked, Approved, Refused, and Paid once the payment is noted. Claimed and
 * Overdue are marks beside it, not statuses: an invoice can be approved and claimed at once.
 */
export function statusChip(i: Pick<PayableInvoice, "status" | "paidOn">): Chip {
  if (i.paidOn) return { label: "Paid", tone: "green", tip: `Paid on ${formatDate(i.paidOn)}, as the accounting system paid it` };
  if (i.status === "approved") return { label: "Approved", tone: "indigo", tip: "Approved by a manager: to be paid" };
  if (i.status === "refused") return { label: "Refused", tone: "red", tip: "Refused by a manager: its lines left the jobs and its number is free again" };
  return { label: "Booked", tone: "amber", tip: "Booked on the jobs: waiting for a manager's approval" };
}

const TRUCKING_TONE: Record<string, PillTone> = { "": "slate", i: "indigo", a: "amber", g: "green", r: "red" };

/** A haulier invoice keeps Trucking's own chip (D3), Paid once Trucking noted it paid - a credit note Settled (Owl Council 3, F4 · H4). */
export function haulierChip(h: Pick<PayableHaulier, "status" | "paidOn"> & Partial<Pick<PayableHaulier, "kind">>): Chip {
  if (h.paidOn && h.kind === "CREDIT_NOTE") return { label: "Settled", tone: "green", tip: `Settled on ${formatDate(h.paidOn)}: paid back or taken off a payment (noted in Trucking)` };
  if (h.paidOn) return { label: "Paid", tone: "green", tip: `Paid on ${formatDate(h.paidOn)} (noted in Trucking)` };
  const chip = INVOICE_STATUS_CHIP[h.status as HaulierInvoiceStatus];
  if (!chip) return { label: h.status || "—", tone: "slate", tip: "Trucking's status" };
  return { label: chip.label, tone: TRUCKING_TONE[chip.tone] ?? "slate", tip: `${chip.hint} (Trucking)` };
}

/**
 * The accepted claims taken off a haulier invoice's expected cost, shown as "Claimed …" once it is approved: before that
 * nothing was settled with them yet, and the invoice may still be changed or rejected.
 */
export const claimedOff = (h: Pick<PayableHaulier, "status" | "claimed">): number => (h.status === "APPROVED" && h.claimed > 0 ? h.claimed : 0);

/**
 * What a haulier invoice is marked with, the same in the table, the Marks filter and the export: Trucking's "do not pay
 * yet" (approved, but the VAT register says not to pay it today; Owl Council 3, D14 (a), H1), overdue, and claims taken off.
 */
export function haulierMarks(h: PayableHaulier): (Chip & { key: string })[] {
  const out: (Chip & { key: string })[] = [];
  if (h.payReasons?.length) out.push({ key: "do_not_pay", label: "Do not pay yet", tone: "red", tip: h.payReasons.join(" · ") });
  if (h.daysOverdue > 0) out.push({ key: "overdue", label: overdueLabel(h.daysOverdue), tone: "red", tip: `Due on ${formatDate(h.dueDate)} and not paid` });
  const off = claimedOff(h);
  if (off > 0) out.push({ key: "claimed", label: `Claimed ${formatAmount(off, h.currency)}`, tone: "amber", tip: "Claims the haulier accepted, taken off what its invoice was checked against" });
  return out;
}

const overdueLabel = (days: number) => `${days} ${days === 1 ? "day" : "days"} overdue`;

/** The warning marks from the Customer Database and the other invoices, in plain words (D14). */
export const MARK_CHIPS: Record<PayableMark, Chip> = {
  not_linked: { label: "Not linked", tone: "amber", tip: "The supplier is only typed: link it to a company of the Customer Database before it is approved" },
  vat_unreliable: { label: "Unreliable VAT payer", tone: "red", tip: "The VAT register lists the supplier as an unreliable payer: check it before paying" },
  account_not_published: {
    label: "Account not published",
    tone: "red",
    tip: "The supplier's bank account is not published in the VAT register: check it before paying",
  },
  bank_changed: { label: "Bank account changed", tone: "amber", tip: "The supplier's bank account changed in the last 30 days: check it before paying" },
  supplier_pending: { label: "Supplier not approved yet", tone: "amber", tip: "The supplier waits for a manager's approval in the Customer Database" },
  supplier_declined: { label: "Supplier declined", tone: "red", tip: "A manager declined the supplier in the Customer Database" },
  low_rating: { label: "Low rating", tone: "amber", tip: "The supplier is rated 2 stars or fewer in the Customer Database" },
  no_terms: { label: "No payment terms", tone: "slate", tip: "Neither the invoice nor the supplier gives a due day: the supplier has no payment days in the Customer Database" },
  same_number_other_supplier: {
    label: "Number used twice",
    tone: "amber",
    tip: "Another supplier's invoice has the same number: maybe one invoice booked twice",
  },
  lines_above_total: {
    label: "Total below its lines",
    tone: "amber",
    tip: "Its lines bill the jobs more than the invoice's total without VAT: maybe two invoices of the same number, or a line entered twice. Check the total in Edit details… before it is approved or paid",
  },
  same_invoice_typed: {
    label: "Booked twice?",
    tone: "amber",
    tip: "The same supplier's invoice of this number is here once linked and once under a typed name: link the typed one to the supplier, and the two become one",
  },
  due_before_issue: { label: "Due before issue", tone: "amber", tip: "The due day is before the issue day: check the dates in Edit details…" },
  issue_in_future: { label: "Issued in the future", tone: "amber", tip: "The issue day is after today: check it in Edit details…" },
  totals_differ: { label: "Totals do not add up", tone: "amber", tip: "The total without VAT and the VAT do not come to the total with VAT: check them in Edit details…" },
  credit_adds_cost: { label: "Credit note adds cost", tone: "red", tip: "A credit note lowers the cost, but its lines add to it: type the real cost on the jobs with a minus" },
};

/** What an open claim means for the invoice as it stands: nothing is held on one already paid or refused. */
function claimedTip(i: Pick<PayableInvoice, "status" | "paidOn">): string {
  if (i.status === "refused") return "An open cost claim disputes it, though it was refused and nothing is paid on it: close the claim";
  if (i.paidOn) return "An open cost claim disputes it, though it is paid already: ask the supplier for a credit note, or close the claim";
  return "An open cost claim disputes it: its payment is held until the claim is settled or withdrawn";
}

/** Every mark a row shows: the server's codes, then what the invoice itself says (overdue, claimed, above estimate…). */
export function rowMarks(i: PayableInvoice): (Chip & { key: string })[] {
  const out: (Chip & { key: string })[] = [];
  if (i.daysOverdue > 0) out.push({ key: "overdue", label: overdueLabel(i.daysOverdue), tone: "red", tip: `Due on ${formatDate(i.due)} and not paid` });
  if (i.claimed) out.push({ key: "claimed", label: "Claimed", tone: "red", tip: claimedTip(i) });
  for (const m of i.marks) {
    const chip = MARK_CHIPS[m] ?? { label: m, tone: "slate" as const, tip: "" };
    // The VAT checks stop a Czech VAT payer's invoice only (the server's reason); any other supplier's mark is a warning.
    if (m === "vat_unreliable" || m === "account_not_published") out.push({ key: m, ...chip, ...(i.vatStop ? { tip: i.vatStop } : { tone: "amber" }) });
    else out.push({ key: m, ...chip });
  }
  if (i.aboveEstimate) out.push({ key: "above", label: "Above estimate", tone: "amber", tip: "A line bills more than its job estimated" });
  if (i.jobBilled) out.push({ key: "billed", label: "Job billed", tone: "slate", tip: "One of its jobs is invoiced to the customer already: a late cost changes the job's profit" });
  if (i.selfDecision) out.push({ key: "self", label: "Self-approval", tone: "slate", tip: "Approved by the manager who entered it: no other manager could" });
  return out;
}

// ── Figures ──

// amountsText and sumAmounts (one figure per currency, never converted) are in @/lib/amounts, shared with Accounts Receivable.

export const haulierAmounts = (h: PayableHaulier): Amounts => [{ currency: h.currency, amount: h.gross }];

// ── Filters ──

export interface PayableFilters {
  search: string;
  onlyMine: boolean;
  /** supplierKey of the chosen supplier; "" for any */
  supplier: string;
}

/** Who a row is from, as the supplier filter tells them apart: the Customer Database company, else the name. */
export const supplierKeyOf = (row: PayableRow): string =>
  row.source === "haulier" ? `c:${row.haulier.haulierCustomerId}` : row.invoice.supplierCustomerId || row.invoice.haulierId ? `c:${row.invoice.supplierCustomerId ?? row.invoice.haulierId}` : `n:${fold(row.invoice.supplier.trim())}`;

export const supplierNameOf = (row: PayableRow): string => (row.source === "haulier" ? row.haulier.haulierName : row.invoice.supplier);

/** The suppliers to pick from, by name. One picked from the Customer Database and one only typed under the same name are told apart. */
export function supplierOptions(rows: readonly PayableRow[], expected: readonly PayableExpected[] = []): { value: string; label: string }[] {
  const by = new Map<string, string>();
  for (const r of rows) if (!by.has(supplierKeyOf(r))) by.set(supplierKeyOf(r), supplierNameOf(r) || "—");
  for (const e of expected) {
    const key = expectedSupplierKey(e);
    if (key && !by.has(key)) by.set(key, e.vendor || "—");
  }
  const options = [...by.entries()].map(([value, label]) => ({ value, label }));
  const linked = new Set(options.filter((o) => o.value.startsWith("c:")).map((o) => fold(o.label.trim())));
  return options
    .map((o) => (o.value.startsWith("n:") && linked.has(fold(o.label.trim())) ? { ...o, label: `${o.label} (not linked)` } : o))
    .sort((a, b) => a.label.localeCompare(b.label));
}

const expectedSupplierKey = (e: PayableExpected): string => (e.supplierCustomerId ? `c:${e.supplierCustomerId}` : e.vendor.trim() ? `n:${fold(e.vendor.trim())}` : "");

const hasWords = (haystack: string, search: string) => {
  const words = fold(search).split(/\s+/).filter(Boolean);
  const text = fold(haystack);
  return words.every((w) => text.includes(w));
};

/**
 * Search (supplier, number, job), Only my jobs and the supplier. A haulier invoice carries no Person in Charge
 * here, so Only my jobs leaves it out.
 */
export function matchesFilters(row: PayableRow, f: PayableFilters): boolean {
  if (f.supplier && supplierKeyOf(row) !== f.supplier) return false;
  if (row.source === "haulier") {
    if (f.onlyMine) return false;
    const h = row.haulier;
    return !f.search.trim() || hasWords(`${h.haulierName} ${h.invoiceNumber} ${h.refs.join(" ")}`, f.search);
  }
  const i = row.invoice;
  if (f.onlyMine && !i.mine) return false;
  // claimJobs: the shipments it bills, those of its master jobs too; shareJobs: one that left but still carries a share.
  return !f.search.trim() || hasWords(`${i.supplier} ${i.vendor} ${i.invoiceNumber} ${i.jobs.join(" ")} ${(i.claimJobs ?? []).map((j) => j.jobNumber).join(" ")} ${(i.shareJobs ?? []).join(" ")}`, f.search);
}

export function expectedMatches(e: PayableExpected, f: PayableFilters): boolean {
  if (f.supplier && expectedSupplierKey(e) !== f.supplier) return false;
  if (f.onlyMine && !e.mine) return false;
  // A master job's cost is found by its shipments' numbers too, as its invoice is on the other tabs (fault 58).
  return !f.search.trim() || hasWords(`${e.vendor} ${e.jobNumber} ${(e.masterShipmentJobs ?? []).join(" ")} ${e.customer} ${chargeLabel(e.category)} ${e.description}`, f.search);
}

// ── The operator's checks (the page: "differs from estimate, arrived on a job not yet billed to the customer, job
// billed and cost still expected, arrived after billing") ──

/** One of its lines bills another figure than its job estimated: a difference the server could work out, not 0. */
export const differsFromEstimate = (i: Pick<PayableInvoice, "lines">): boolean => i.lines.some((l) => l.difference !== null && round2(l.difference) !== 0);

/** None of its jobs is invoiced to the customer yet, in full or in part, so the cost can still go on the customer's invoice. A refused
 * invoice is off the jobs (D12): it arrived on none. */
export const arrivedOnUnbilledJob = (i: Pick<PayableInvoice, "jobBilled" | "jobPartlyBilled" | "status">): boolean => !i.jobBilled && !i.jobPartlyBilled && i.status !== "refused";

export type InvoiceCheck = "differs" | "unbilled_job" | "after_billing";
export type ExpectedCheck = "job_billed";

export const INVOICE_CHECKS: CheckDef<InvoiceCheck>[] = [
  { key: "differs", label: "Differs from estimate", tip: "A line bills more or less than its job estimated" },
  { key: "unbilled_job", label: "Arrived on a job not yet billed", tip: "None of its jobs is invoiced to the customer yet: the cost can still be billed on" },
  {
    key: "after_billing",
    label: "Arrived after billing",
    tip: "Booked on or after the day one of its jobs was first invoiced to the customer: a cost that came after billing",
  },
];

export const EXPECTED_CHECKS: CheckDef<ExpectedCheck>[] = [
  { key: "job_billed", label: "Job billed, cost still expected", tip: "The job is invoiced to the customer already and this estimated cost has no invoice yet" },
];

/**
 * Whether a row passes one check. A haulier invoice carries no estimate nor the job's billing here, so a check
 * leaves it out, as Only my jobs does.
 */
export function invoiceCheck(row: PayableRow, check: InvoiceCheck): boolean {
  if (row.source === "haulier") return false;
  const i = row.invoice;
  if (check === "differs") return differsFromEstimate(i);
  if (check === "unbilled_job") return arrivedOnUnbilledJob(i);
  return i.arrivedAfterBilling;
}

export const expectedCheck = (e: PayableExpected, check: ExpectedCheck): boolean => (check === "job_billed" ? e.jobBilled : false);

// ── What may be done to an invoice ──

export const MIN_REASON = 3;
export const reasonOk = (reason: string) => reason.trim().length >= MIN_REASON;

export interface ActionState {
  /** offered at all */
  shown: boolean;
  /** why it can't be done now ("" when it can) */
  blocked: string;
}

export interface PayableActions {
  approve: ActionState;
  refuse: ActionState;
  takeBackApproval: ActionState;
  markPaid: ActionState;
  takeBackPayment: ActionState;
  linkSupplier: ActionState;
  editDetails: ActionState;
}

// As the server words it (lib/supplierInvoices NO_AMOUNT).
const NO_AMOUNT = "This invoice has no amount yet: fill in the real cost on its job's buying line, with the invoice number";

/** Whether none of its lines has a real cost: the invoice has no amount (the list's "—", amounts are the lines'). */
export const hasNoAmount = (i: Pick<PayableInvoice, "amounts">): boolean => i.amounts.length === 0;

/** Whether its own total can still be entered: never once it is paid or refused (server setDetails). */
export const canEnterTotal = (i: Pick<PayableInvoice, "status" | "paidOn">): boolean => i.status !== "refused" && !i.paidOn;

/** Under the amount to pay: whether it is the invoice's total with VAT, or only what its lines bill, and why. */
export function payableHint(i: Pick<PayableInvoice, "payable" | "amounts" | "missingAmount" | "paidOn" | "totalNet" | "vatAmount" | "totalGross" | "status">): string {
  if (i.status === "refused") return "Refused: nothing is paid on it";
  // Its jobs' lines are in several currencies: one amount is paid, the one printed on the document.
  if (i.paidOn && i.amounts.length > 1 && !i.payable.some((a) => a.withVat)) return "Paid with no one total entered for its lines in several currencies: what was paid is not known, an estimate at the ČNB rate is shown where there is one";
  if (i.payable.some((a) => a.estimated)) return `An estimate at the ČNB rate, not to be paid. ${i.missingAmount}`;
  if (!i.payable.length) return i.amounts.length > 1 ? i.missingAmount || "No ČNB rate could be read to estimate it" : "No amount yet";
  if (i.payable.every((a) => a.withVat)) return "The invoice's total with VAT";
  if (i.totalGross !== null || (i.totalNet !== null && i.vatAmount !== null)) return "As its lines bill the jobs: the invoice's total does not fit them, check it (Edit details…)";
  return "As its lines bill the jobs: the total with VAT is not known (Edit details…)";
}

// ── The totals of "Edit details…" or the reading (User Council, Anything new 2) ──

/** Where the invoice's own totals come from: typed in "Edit details…", read from the document, both, or nowhere. */
export type TotalsSource = "typed" | "read" | "read_then_typed" | "merged" | "none";

const TOTAL_KEYS = ["totalNet", "vatAmount", "totalGross"];

/**
 * Totals typed in "Edit details…" leave a "details changed" event naming them; a reading only fills what is empty
 * (supplierInvoiceRepository.fillFromReading), so typed totals stay typed.
 */
export function totalsSource(i: Pick<PayableInvoice, "totalNet" | "vatAmount" | "totalGross" | "source" | "document">, events: readonly Pick<interfaces.PayableEventItem, "action" | "payload">[]): TotalsSource {
  if (i.totalNet === null && i.vatAmount === null && i.totalGross === null) return "none";
  const totalsIn = events.filter((e) => e.action === "details_changed" && TOTAL_KEYS.some((k) => k in (e.payload ?? {})));
  // Taken over with another record's lines: typed or read there, which is not known here.
  const typed = totalsIn.some((e) => !("mergedFrom" in e.payload));
  if (!typed && totalsIn.length) return "merged";
  const read = i.source === "reading" || !!i.document;
  // Nothing was ever read onto it: typed, also when the change itself is not in its history (two invoices joined).
  return read ? (typed ? "read_then_typed" : "read") : "typed";
}

export const TOTALS_SOURCE_LABELS: Record<TotalsSource, string> = {
  typed: "Typed by hand (Edit details…)",
  read: "As read from the document",
  read_then_typed: "Read from the document, changed by hand (Edit details…)",
  merged: "Taken over from the invoice joined to this one",
  none: "",
};

/**
 * When the invoice's own currency is on none of its lines while a total of it is known: the two can't be compared as
 * figures, so both are said. Null when they share a currency, or nothing is owed (refused).
 */
export function currencyMismatch(i: Pick<PayableInvoice, "totalNet" | "totalGross" | "currency" | "amounts" | "status">): { currency: string; lines: Amounts } | null {
  if (i.status === "refused" || (i.totalNet === null && i.totalGross === null) || !i.currency || !i.amounts.length) return null;
  return i.amounts.some((a) => a.currency === i.currency) ? null : { currency: i.currency, lines: i.amounts };
}

/**
 * When the invoice's total without VAT is not what its job lines bill: both figures, for a plain warning; null when
 * they agree, no total is given, or the lines are in another currency (currencyMismatch). Lines in several currencies
 * are not added up here: a total above those of its own currency may well be all of them. A credit note's total may be written without its minus. Never for a refused
 * invoice: its lines were taken off the jobs and nothing is owed on it, so there is nothing to put right.
 */
export function totalVsLines(i: Pick<PayableInvoice, "totalNet" | "totalGross" | "currency" | "amounts" | "kind" | "status">): { total: number; currency: string; lines: Amounts } | null {
  if (i.status === "refused" || i.totalNet === null || currencyMismatch(i)) return null;
  const total = Number(i.totalNet);
  if (!Number.isFinite(total)) return null;
  const currency = i.currency || i.amounts[0]?.currency || "";
  const [only, ...more] = i.amounts;
  const same = (a: number, b: number) => (i.kind === "credit_note" ? round2(Math.abs(a)) === round2(Math.abs(b)) : round2(a) === round2(b));
  if (only && !more.length && only.currency === currency && same(only.amount, total)) return null;
  const own = i.amounts.find((a) => a.currency === currency);
  const oneWay = i.amounts.every((a) => Math.sign(a.amount) === Math.sign(i.amounts[0]!.amount));
  if (more.length && own && (!oneWay || round2(Math.abs(total)) > round2(Math.abs(own.amount)))) return null;
  return { total, currency, lines: i.amounts };
}

// As the server words it (lib/supplierInvoices approvalProblem): four eyes (D8).
export const OWN_ENTRY = "You entered this invoice: another manager approves it";

/**
 * Who is looking, for the four-eyes rule (D8): their e-mail, and whether the company has another manager (a sole
 * manager approves what they entered, marked as their own decision). Unknown (the users not read): nothing is greyed,
 * the server still refuses.
 */
export interface Viewer {
  email: string;
  anotherManager: boolean;
}

/** Whether the viewer entered this invoice and another manager is there to approve it (the server's four eyes). */
export const ownEntryBlocked = (i: Pick<PayableInvoice, "enteredBy">, viewer: Viewer | null | undefined): boolean =>
  !!viewer?.anotherManager && !!i.enteredBy.trim() && i.enteredBy.trim().toLowerCase() === viewer.email.trim().toLowerCase();

/**
 * Linked to a company since deleted, as the server words it. An approved invoice is linked to another company only once
 * its approval is taken back (fault 57); a paid or refused one stays as it is.
 */
export function supplierGoneText(i: Pick<PayableInvoice, "status" | "paidOn">): string {
  const gone = "The supplier was deleted from the Customer Database";
  if (i.paidOn || i.status === "refused") return gone;
  return i.status === "approved" ? `${gone}: take back the approval, then link the invoice to another company` : `${gone}: link the invoice to another company first`;
}

const off: ActionState = { shown: false, blocked: "" };
const on = (blocked = ""): ActionState => ({ shown: true, blocked });

/**
 * What the drawer offers (services/supplierInvoice): approving, refusing, paying and linking are for managers
 * (D5, D8, D11, D13); the details are anyone's while the invoice waits for approval and a manager's once approved,
 * never once paid or refused.
 */
export function actionsFor(i: PayableInvoice, canDecide: boolean, viewer?: Viewer | null): PayableActions {
  const paid = !!i.paidOn;
  const notLinked = !i.supplierCustomerId && !i.haulierId;
  // A line with no real cost: there is nothing to approve or pay yet (User Council A1). Any line, not only all of them
  // (mock council M2: one amount of two typed was approved and paid short) - the server's own reason, per invoice.
  const noAmount = i.missingAmount || (hasNoAmount(i) ? NO_AMOUNT : "");
  // The four-eyes refusal greyed in advance, as the other reasons are (user council A8: it came only after the click).
  const ownEntry = ownEntryBlocked(i, viewer) ? OWN_ENTRY : "";
  return {
    approve:
      canDecide && i.status === "booked"
        ? on(noAmount || (notLinked ? "Link the supplier first: an invoice is approved only for a supplier of the Customer Database" : i.supplierGone ? supplierGoneText(i) : i.vatStop || ownEntry))
        : off,
    refuse: canDecide && i.status !== "refused" && !paid ? on() : off,
    takeBackApproval: canDecide && i.status === "approved" && !paid ? on() : off,
    markPaid: canDecide && i.status === "approved" && !paid ? on((i.supplierGone && supplierGoneText(i)) || noAmount || (i.claimed ? "A claim on this invoice is open: settle or withdraw it before paying" : i.vatStop)) : off,
    takeBackPayment: canDecide && paid ? on() : off,
    linkSupplier: canDecide && i.status === "booked" ? on() : off,
    editDetails: i.status !== "refused" && !paid && (i.status === "booked" || canDecide) ? on() : off,
  };
}

/**
 * Why the payment can't be noted on that day, or "" (the server's paymentProblem, for the day only): not before the
 * invoice's paidNotBefore - its received day, not its booked one; null for one never stamped received, which may be
 * noted paid on any past day.
 */
export function paidDayProblem(day: string, today: string, invoice: Pick<PayableInvoice, "paidNotBefore">): string {
  const notBefore = invoice.paidNotBefore;
  if (!day) return "Pick the day it was paid";
  if (day > today) return "The day it was paid cannot be after today";
  if (notBefore && day < notBefore) return `The day it was paid cannot be before it was booked (${formatDate(notBefore)})`;
  return "";
}

// ── Raise a claim (build step 5, D15) ──

/** A job a claim on the invoice can be raised on: a claim belongs to one shipment, as on the job's Claim tab. */
export interface ClaimJob {
  shipmentId: string;
  jobNumber: string;
}

/**
 * Whether the drawer offers Raise a claim, and why it can't be used now ("" when it can). Anyone may raise one, as
 * on the job's Claim tab; a refused invoice is off the jobs (D12), so there is nothing left to dispute. The jobs come
 * from the server: its lines' shipments, and for a master job's line the shipments of that master job.
 */
export function raiseClaimState(i: Pick<PayableInvoice, "status" | "claimJobs">): ActionState {
  if (i.status === "refused") return off;
  // An older server sends no claimJobs (web deployed first).
  return on(i.claimJobs?.length ? "" : "It has no shipment a claim could be raised on");
}

/** What the claim starts with: the invoice it disputes, its supplier as the lines name it, its number and currency. */
export function claimStart(i: Pick<PayableInvoice, "id" | "vendor" | "supplier" | "invoiceNumber" | "currency" | "amounts">) {
  const supplier = (i.vendor || i.supplier).trim();
  const currency = i.currency || i.amounts[0]?.currency || "";
  return {
    values: { supplierInvoiceId: i.id, supplier, invoiceNumber: i.invoiceNumber, claimCurrency: currency },
    // The dialog's invoice select names it as the job's Claim tab does: "Supplier · number".
    option: { value: i.id, label: [supplier, i.invoiceNumber].filter(Boolean).join(" · ") || "Supplier invoice", vendor: supplier, invoiceNumber: i.invoiceNumber, currency },
  };
}

// ── History ──

export const EVENT_LABELS: Record<string, string> = {
  booked: "Booked",
  approved: "Approved",
  approval_taken_back: "Approval taken back",
  refused: "Refused",
  paid: "Marked paid",
  payment_taken_back: "Payment taken back",
  line_changed: "A line changed: back to approval",
  details_changed: "Details changed",
};

/** What a "line changed" event names: a cost line's fields in the words of Costs Breakdown, else as written. */
const LINE_FIELD_LABELS: Record<string, string> = {
  realAmount: "real cost",
  realQty: "quantity",
  realCurrency: "currency",
  invoiceNumber: "invoice number",
  vendor: "supplier",
  supplierCustomerId: "supplier",
  haulierId: "supplier",
  category: "charge",
  description: "description",
};

export const lineChangeText = (changed: readonly unknown[]): string => [...new Set(changed.map((c) => LINE_FIELD_LABELS[String(c)] ?? String(c)))].join(", ");

export const SOURCE_LABELS: Record<PayableInvoice["source"], string> = {
  reading: "Document / Text Reading",
  typed: "Typed in Costs Breakdown",
  master_job: "A master job's costs",
  backfill: "Gathered from lines entered before",
};

// ── CSV (D20) ──

const plain = (n: number) => csvNumber(round2(n).toFixed(2));

/**
 * The rows of the tab as a CSV, the list finance takes to the bank (D20). One line per invoice, with its one amount.
 */
export function invoicesCsv(rows: readonly PayableRow[]): string[][] {
  const head = ["Source", "Supplier", "Invoice number", "Kind", "Jobs", "Booked on", "Issue date", "Due", "Due from", "Days overdue", "Amount", "Currency", "VAT", "Status", "Marks", "Paid on"];
  const out: string[][] = [head];
  for (const r of rows) {
    if (r.source === "haulier") {
      const h = r.haulier;
      out.push(["Trucking", h.haulierName, h.invoiceNumber, h.kind === "CREDIT_NOTE" ? "credit note" : "invoice", h.refs.join(" "), "", h.issueDate ?? "", h.dueDate ?? "", h.dueDate ? "invoice" : "", String(h.daysOverdue || ""), plain(h.gross), h.currency, "with VAT", haulierChip(h).label, haulierMarks(h).map((m) => m.label).join("; "), h.paidOn ?? ""]);
      continue;
    }
    const i = r.invoice;
    const marks = rowMarks(i).map((m) => m.label).join("; ");
    // Lines in several currencies with no rate to estimate them by: no amount at all, not one of 0.
    const unknown = !i.payable.length && i.amounts.length > 1;
    const amounts = i.payable.length ? i.payable : [{ currency: unknown ? "" : i.currency, amount: 0, withVat: false, estimated: unknown }];
    for (const a of amounts) {
      out.push([
        "Accounts Payable",
        i.supplier,
        i.invoiceNumber,
        i.kind === "credit_note" ? "credit note" : "invoice",
        i.jobs.join(" "),
        i.bookedOn,
        i.issueDate ?? "",
        i.due ?? "",
        i.dueSource === "none" ? "" : i.dueSource,
        String(i.daysOverdue || ""),
        unknown ? "" : plain(a.amount),
        a.currency,
        a.withVat ? "with VAT" : a.estimated ? `without VAT, ${unknown ? "no amount" : "estimate"}${canEnterTotal(i) ? ": enter the invoice's total" : ""}` : "without VAT",
        statusChip(i).label,
        marks,
        i.paidOn ?? "",
      ]);
    }
  }
  return out;
}

/** The marks of an expected cost, the same in the table and the export. */
export function expectedMarks(e: Pick<PayableExpected, "jobBilled" | "realCostIn" | "afterInvoicing">): (Chip & { key: string })[] {
  const out: (Chip & { key: string })[] = [];
  // Said instead of "Job billed": it is known and agreed, not forgotten (Council Outlay 19, F2).
  if (e.afterInvoicing) out.push({ key: "after", label: "After invoicing", tone: "indigo", tip: "The agent's charge, agreed by a manager once the customer was invoiced: the customer's invoice does not have it. The agent was asked for its invoice" });
  else if (e.jobBilled) out.push({ key: "billed", label: "Job billed", tone: "amber", tip: "The job is invoiced to the customer already, and this cost is still expected" });
  if (e.realCostIn) {
    out.push({
      key: "number",
      label: "Number missing",
      tone: "amber",
      tip: "The real cost is in (shown here), but no invoice number: fill the number in on the job, and it becomes an invoice here",
    });
  }
  return out;
}

/** The accrual list. Trucking's haulier costs are accrued in Trucking, so each row says where it counts: added up here too they would count twice. */
export function expectedCsv(rows: readonly PayableExpected[]): string[][] {
  return [
    ["Job", "Customer", "Charge", "Description", "Vendor", "Estimate", "Currency", "Job status", "Created on", "Accrued in", "Marks"],
    ...rows.map((e) => [e.jobNumber, e.customer, e.category ? chargeLabel(e.category) : "", e.description, e.vendor, plain(e.estimate), e.currency, statusLabel(e.jobStatus), e.createdOn, e.fromTrucking ? "Trucking (Month-end)" : "Accounts Payable", expectedMarks(e).map((m) => m.label).join("; ")]),
  ];
}

// ── Links ──

/** An expected cost's job: its Costs Breakdown, or the master job it was typed on. */
export const expectedHref = (e: Pick<PayableExpected, "shipmentId" | "masterJobId">): string | null =>
  lineHref({ kind: e.masterJobId ? "master_job" : "job", shipmentId: e.shipmentId || null, masterJobId: e.masterJobId });

/** A line's job, a shipment or a master job: each opens on its Costs Breakdown. */
export function lineHref(l: Pick<interfaces.PayableLineItem, "kind" | "shipmentId" | "masterJobId">): string | null {
  if (l.kind === "master_job") return l.masterJobId ? `/master-jobs?open=${encodeURIComponent(l.masterJobId)}&tab=costs` : null;
  return l.shipmentId ? `/shipments/${encodeURIComponent(l.shipmentId)}?tab=costs` : null;
}

/** A line of money collected for the agent that is not in yet: "CZLCL1 · Pick-up, 80.00 USD: invoice INV-9 not paid in full". */
export const notCollectedWords = (l: interfaces.NotCollectedItem): string =>
  `${[l.jobNumber, `${l.description}, ${fmtMoney(l.amount, l.currency, true)}`].filter(Boolean).join(" · ")}: ${l.state === "open" ? `invoice ${l.invoiceNumber} not paid in full` : "not invoiced to the consignee yet"}`;
