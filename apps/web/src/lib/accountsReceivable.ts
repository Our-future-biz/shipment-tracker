import type { PillTone } from "@/components/Pill";
import type { ChipItem } from "@/components/finance/ChipList";
import type { interfaces } from "@/lib/api/client";
import { formatDate } from "@/lib/date";
import { money } from "@/lib/money";

// Finance → Accounts Receivable (Council Outlay 10, D3): the words and links every page uses for what customers owe -
// the Accounts Receivable page, the customer's Finance tab, the job's invoice panel, the bell and the warnings. One
// invoice reads the same everywhere. "Paid" here means paid by the customer; in Accounts Payable it means paid by us.

export type ReceivableStatus = "unpaid" | "part_paid" | "paid" | "written_off" | "credited" | "cancelled";
export type ReceivableMark =
  | "overdue"
  | "part_credited"
  | "to_refund"
  | "prepayment"
  | "promised"
  | "promise_broken"
  | "disputed"
  | "reminded"
  | "reminder_not_sent"
  | "not_in_customer_list"
  | "write_off_waiting"
  | "part_written_off"
  | "bank_charge";

/** The Accounts Receivable page opened on one customer invoice. */
export const arInvoiceHref = (invoiceId: string): string => `/accounts-receivable?invoice=${encodeURIComponent(invoiceId)}`;

const STATUS: Record<ReceivableStatus, { label: string; tone: PillTone; title: string }> = {
  unpaid: { label: "Unpaid", tone: "indigo", title: "Nothing paid by the customer yet" },
  part_paid: { label: "Part paid", tone: "amber", title: "The customer paid part of it" },
  paid: { label: "Paid", tone: "green", title: "Paid by the customer" },
  written_off: { label: "Written off", tone: "slate", title: "Closed by a write-off or a bank charge a second manager confirmed: the customer paid nothing" },
  credited: { label: "Credited", tone: "slate", title: "Cancelled by a credit note" },
  cancelled: { label: "Cancelled", tone: "slate", title: "Withdrawn on its issue day and issued again under a new number" },
};

export const statusLabel = (s: ReceivableStatus): string => STATUS[s]?.label ?? s;
export const statusTone = (s: ReceivableStatus): PillTone => STATUS[s]?.tone ?? "slate";
export const statusTitle = (s: ReceivableStatus): string => STATUS[s]?.title ?? "";

/** What "Not in the customer's list" means: the Finance tab reads the issued invoices themselves, only the copy lacks it. */
export const NOT_IN_LIST_TITLE =
  "The copy kept with the customer lacks it. The customer's Finance tab, the credit warnings and the managers' pages count it all the same; the copy is what they fall back to when Invoicing can't be asked. A manager can send it again";

/** What the marks beside the status need from the row. */
export interface MarkFacts {
  marks: readonly ReceivableMark[];
  /** What it is to refund for: a cancelled invoice has no credit note */
  status?: ReceivableStatus;
  daysOverdue: number;
  leftToPay: number;
  currency: string;
  promisedOn: string | null;
  reminderLevel: number;
  lastRemindedOn: string | null;
}

/** "2026-11-25" → "25.11." (the year is left out on a chip). */
const dayMonth = (ymd: string | null): string => (ymd ? formatDate(ymd).replace(/\d{4}$/, "") : "");

/** Why money is to be refunded, and how much. */
function toRefundTitle(r: MarkFacts): string {
  const owe = `we owe the customer ${money(Math.abs(r.leftToPay))} ${r.currency}`;
  if (r.status === "cancelled") return `Cancelled after it was paid: ${owe}. Refund the payment, or move it to the invoice issued instead`;
  return r.status === "credited" || r.marks.includes("part_credited") ? `Credited after it was paid: ${owe}` : `More was paid than is owed: ${owe}`;
}

/** One chip per mark, in the order the eye needs them: overdue first, the notes after. */
export function markChips(r: MarkFacts): ChipItem[] {
  const has = (m: ReceivableMark) => r.marks.includes(m);
  const chips: ChipItem[] = [];
  if (has("overdue")) chips.push({ key: "overdue", label: `${r.daysOverdue} day${r.daysOverdue === 1 ? "" : "s"} overdue`, tone: "red", title: "Past its due day, by the day in Prague" });
  if (has("promise_broken")) chips.push({ key: "promise_broken", label: "Promise passed", tone: "red", title: `The customer promised to pay by ${formatDate(r.promisedOn)}` });
  if (has("promised")) chips.push({ key: "promised", label: `Promised till ${dayMonth(r.promisedOn)}`, tone: "slate", title: `The customer promised to pay by ${formatDate(r.promisedOn)}` });
  if (has("disputed")) chips.push({ key: "disputed", label: "Disputed", tone: "amber", title: "The customer disputes it: it stays owed, and no reminder goes out" });
  if (has("to_refund")) chips.push({ key: "to_refund", label: "To refund", tone: "amber", title: toRefundTitle(r) });
  if (has("part_credited")) chips.push({ key: "part_credited", label: "Part credited", tone: "amber", title: "A credit note lowered it" });
  if (has("prepayment")) chips.push({ key: "prepayment", label: "Prepayment", tone: "indigo", title: "The customer's terms are prepayment: due on the day it was issued" });
  if (has("reminded")) chips.push({ key: "reminded", label: `Reminded ${dayMonth(r.lastRemindedOn)}`, tone: "slate", title: `Last reminded on ${formatDate(r.lastRemindedOn)}. Highest so far: ${r.reminderLevel >= 3 ? "final notice" : `reminder ${r.reminderLevel}`}` });
  if (has("reminder_not_sent"))
    chips.push({ key: "reminder_not_sent", label: "Reminder not sent", tone: "red", title: "The app's own reminder failed or may not have gone out: the reason is in the invoice's History, under E-mails from the app. Call the customer, or send one and record it" });
  if (has("write_off_waiting")) chips.push({ key: "write_off_waiting", label: "Waiting for a second manager", tone: "amber", title: "A write-off or bank charge counts only once another manager confirms it" });
  if (has("part_written_off")) chips.push({ key: "part_written_off", label: "Part written off", tone: "slate", title: "Part of it was closed by a confirmed write-off" });
  if (has("bank_charge")) chips.push({ key: "bank_charge", label: "Bank charge", tone: "slate", title: "The bank's charge was closed as a bank charge, confirmed by a second manager" });
  if (has("not_in_customer_list")) chips.push({ key: "not_in_customer_list", label: "Not in the customer's list", tone: "red", title: NOT_IN_LIST_TITLE });
  return chips;
}

export const AGING_LABEL: Record<"current" | "1-30" | "31-60" | "61-90" | "90+", string> = {
  current: "Current",
  "1-30": "1–30 days",
  "31-60": "31–60 days",
  "61-90": "61–90 days",
  "90+": "90+ days",
};

export const REMINDER_LEVEL_LABEL: Record<1 | 2 | 3, string> = { 1: "Reminder 1", 2: "Reminder 2", 3: "Final notice" };

/** One e-mail of the app, in a line: "Reminder 1 e-mailed", "to x@y.cz · automatic" (the invoice's history, the customer's statements). */
export function mailLine(m: Pick<interfaces.ReceivableMailItem, "kind" | "reminderLevel" | "status" | "recipient" | "automatic" | "by" | "currency" | "error">): { title: string; detail: string; failed: boolean } {
  const level = m.reminderLevel === 1 || m.reminderLevel === 2 || m.reminderLevel === 3 ? REMINDER_LEVEL_LABEL[m.reminderLevel] : "Reminder";
  const what = m.kind === "statement" ? `Statement (${m.currency})` : level;
  const failed = m.status === "failed";
  const title = `${what} ${failed ? "not sent" : "e-mailed"}`;
  const who = m.automatic ? "automatic" : m.by ? `by ${m.by}` : "";
  const detail = [m.recipient ? `to ${m.recipient}` : "", who, failed && m.error ? `why: ${m.error}` : ""].filter(Boolean).join(" · ");
  return { title, detail, failed };
}
