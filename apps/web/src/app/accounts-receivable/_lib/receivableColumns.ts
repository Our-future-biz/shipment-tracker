import { amountSearchText } from "@/lib/amounts";
import { AGING_LABEL, REMINDER_LEVEL_LABEL, statusLabel } from "@/lib/accountsReceivable";
import { formatDate } from "@/lib/date";
import { tableModel, type TableModel } from "@/lib/tableModel";
import {
  amountText,
  isOverLimit,
  limitText,
  paidText,
  passesCheck,
  RECEIVABLE_CHECKS,
  type LimitState,
  type ReceivableCheck,
  type ReceivableCustomer,
  type ReceivableRow,
} from "./receivables";

// Finance → Accounts Receivable's Filter and Columns, the bar Accounts Payable and Invoicing have (the page: "the same
// bar … Filter and Columns, saved filters and columns"). The generic model is @/lib/tableModel; only the columns and
// the operator's checks of this page are here, each table under a scope of its own, so nothing is shared with Accounts
// Payable or Invoicing. The mock's columns show at first; the optional ones (DUZP, CZK, Credited, the people, the terms,
// the last reminder, the age) are picked in Columns. Pure, so it is unit-tested.

const day = (v: string | null | undefined) => (v ? formatDate(v) : "");

/** The scope of the invoices table's columns and saved sets (new with this page). */
export const RECEIVABLE_SCOPE = "accounts-receivable";
export const CUSTOMER_SCOPE = "accounts-receivable-customers";

// The table's order (user council A5): at 1440 px the mock's ten columns were 1,566 px in a 1,114 px box, and Status,
// Currency and Paid were off-screen. So Status comes right after the number, and Issued after Paid - Due is the day that
// is chased. Only this order moved: a saved set of columns is a set (normalizeColumns puts it in this order), so every
// saved set and template still shows what it showed.
export const RECEIVABLE_COLUMNS = [
  { key: "number", title: "Invoice number" },
  { key: "status", title: "Status", options: ["Unpaid", "Part paid", "Paid", "Written off", "Credited", "Cancelled"] },
  { key: "customer", title: "Customer" },
  { key: "job", title: "Job" },
  { key: "due", title: "Due" },
  { key: "gross", title: "Amount with VAT" },
  { key: "left", title: "Left to pay" },
  { key: "currency", title: "Currency" },
  { key: "paid", title: "Paid" },
  { key: "issued", title: "Issued" },
  // Off at first (the page): picked in Columns.
  { key: "duzp", title: "DUZP" },
  { key: "czk", title: "Amount in CZK" },
  { key: "credited", title: "Credited" },
  { key: "salesOwner", title: "Sales Owner" },
  { key: "pic", title: "Person in Charge" },
  { key: "issuedBy", title: "Issued by" },
  { key: "terms", title: "Payment terms" },
  { key: "reminder", title: "Last reminder" },
  { key: "aging", title: "Aging", options: Object.values(AGING_LABEL) },
];

/** The columns shown at first: the mock's; one stable array, as useColumnPrefs needs. */
export const RECEIVABLE_DEFAULT_COLUMNS: string[] = ["number", "status", "customer", "job", "due", "gross", "left", "currency", "paid", "issued"];

const RECEIVABLE_VIEW = { scope: RECEIVABLE_SCOPE, defaults: RECEIVABLE_DEFAULT_COLUMNS };

/** A user's name by the e-mail a person is stored by; "" when unknown (the users not loaded, or no user's e-mail). */
export type NameOf = (email: string) => string;
const noNames: NameOf = () => "";

/** A person as the Filter panel matches them: the name the list shows and the e-mail it is stored by (mock test run). */
const personText = (email: string, nameOf: NameOf) => [nameOf(email), email].filter(Boolean).join(" ");

/** A person as the list shows them (PersonName): the user's name, else the e-mail they are stored by. */
export const personShown = (email: string, nameOf: NameOf = noNames): string => nameOf(email.trim()) || email.trim();

/** Who issued it, by name: one of the users, else the name the server gave (a deactivated user, a superadmin). */
export const issuerNames = (r: ReceivableRow, nameOf: NameOf): NameOf => (email) => nameOf(email) || (email.trim() === r.issuedBy.trim() ? (r.issuedByName ?? "") : "");

/**
 * The order of a people column (Sales Owner, Person in Charge, Issued by): by what the cell shows, the name - by the e-mail behind
 * it, "z.adam@…" (Adam Zelený) came after "eva@…" (Eva Nová) (review of system-22). One who is no user's, or every one
 * while the users load, by the e-mail the cell shows then.
 */
export const byPerson =
  (of: (r: ReceivableRow) => string, nameOf: NameOf = noNames) =>
  (a: ReceivableRow, b: ReceivableRow): number =>
    personShown(of(a), issuerNames(a, nameOf)).localeCompare(personShown(of(b), issuerNames(b, nameOf)));

/** A cell's text in the invoices table, as the row shows it (the Filter panel matches it). */
export function receivableCellText(r: ReceivableRow, key: string, nameOf: NameOf = noNames): string {
  switch (key) {
    case "number":
      return [r.number, ...r.creditNoteNumbers].join(" ");
    case "customer":
      return r.customer;
    case "job":
      return r.jobNumber;
    case "issued":
      return day(r.issueDate);
    case "due":
      // Not the due day of a cancelled one: the row shows none.
      return r.status === "cancelled" ? "" : [day(r.dueDate), r.daysOverdue > 0 ? `${r.daysOverdue} ${r.daysOverdue === 1 ? "day" : "days"} overdue` : ""].filter(Boolean).join(" · ");
    case "gross":
      return amountSearchText(amountText(r.gross, r.currency));
    case "left":
      return amountSearchText(amountText(r.leftToPay, r.currency));
    case "currency":
      return r.currency;
    case "status":
      return statusLabel(r.status);
    case "paid":
      return r.paid > 0 ? amountSearchText(paidText(r)) : "";
    case "duzp":
      return day(r.duzp);
    case "czk":
      return amountSearchText(amountText(r.grossCzk, "CZK"));
    case "credited":
      return r.credited ? amountSearchText(amountText(r.credited, r.currency)) : "";
    case "salesOwner":
      return personText(r.salesOwner, nameOf);
    case "pic":
      return [personText(r.personInCharge, nameOf), personText(r.holidayCover, nameOf)].filter(Boolean).join(" ");
    case "issuedBy":
      return personText(r.issuedBy, issuerNames(r, nameOf));
    case "terms":
      return r.paymentTerms;
    case "reminder":
      return r.reminderLevel > 0 ? `${REMINDER_LEVEL_LABEL[Math.min(r.reminderLevel, 3) as 1 | 2 | 3]} ${day(r.lastRemindedOn)}`.trim() : "";
    case "aging":
      return r.agingBucket ? AGING_LABEL[r.agingBucket] : "";
    default:
      return "";
  }
}

/**
 * The invoices table's model. Its checks read today (Prague's day, as the server's `today` says it), so the model is
 * made per day; its column view keeps one stable defaults array, so the saved columns are read once. "Not reminded by
 * the app" reads the day the automatic reminders start (the server's autoRemindersSince; null: off or not set).
 * `nameOf`: the users' names, so the Filter panel finds a person by the name the list shows as well as by e-mail.
 */
export function receivableTable(today: string, autoRemindersSince: string | null = null, nameOf: NameOf = noNames): TableModel<ReceivableRow, ReceivableCheck> {
  const m = tableModel<ReceivableRow, ReceivableCheck>({
    scope: RECEIVABLE_SCOPE,
    columns: RECEIVABLE_COLUMNS,
    first: "number",
    checks: RECEIVABLE_CHECKS,
    checksTitle: "Show only",
    cellText: (r, key) => receivableCellText(r, key, nameOf),
    passesCheck: (r, check) => passesCheck(r, check, today, autoRemindersSince),
  });
  return { ...m, view: RECEIVABLE_VIEW };
}

// ── By customer ──

/** A By customer row with its limit worked out (the one converted figure, @/lib/fx), so the Filter panel can check it. */
export type CustomerRow = ReceivableCustomer & { key: string; limit: LimitState | null };

export const customerRowsOf = (rows: readonly ReceivableCustomer[], limits: ReadonlyMap<string, LimitState>): CustomerRow[] =>
  rows.map((c) => ({ ...c, key: `${c.customerId}|${c.currency}`, limit: limits.get(c.customerId) ?? null }));

export type CustomerCheck = "over_limit" | "over_60";

export const CUSTOMER_CHECKS: { key: CustomerCheck; label: string; tip: string }[] = [
  { key: "over_limit", label: "Over limit", tip: "What the customer owes in all, converted at today's rates, is above its credit limit" },
  { key: "over_60", label: "Owes over 60 days", tip: "Something is more than 60 days past its due day" },
];

export function customerCellText(c: CustomerRow, key: string, nameOf: NameOf = noNames): string {
  const figure = (v: number) => (v ? amountSearchText(amountText(v, c.currency)) : "");
  switch (key) {
    case "customer":
      return isOverLimit(c.limit ?? undefined) ? `${c.customer} Over limit` : c.customer;
    case "salesOwner":
      return personText(c.salesOwner, nameOf);
    case "currency":
      return c.currency;
    case "unpaid":
      return figure(c.unpaid);
    case "creditLimit":
      return limitText(c.limit);
    case "current":
      return figure(c.current);
    case "d1to30":
      return figure(c.d1to30);
    case "d31to60":
      return figure(c.d31to60);
    case "d61to90":
      return figure(c.d61to90);
    case "d90plus":
      return figure(c.d90plus);
    case "oldestDue":
      return day(c.oldestDue);
    case "invoices":
      return String(c.invoices);
    default:
      return "";
  }
}

const CUSTOMER_COLUMNS = [
  { key: "customer", title: "Customer" },
  { key: "salesOwner", title: "Sales Owner" },
  { key: "currency", title: "Currency" },
  { key: "unpaid", title: "Unpaid" },
  { key: "creditLimit", title: "Credit limit" },
  { key: "current", title: AGING_LABEL.current },
  { key: "d1to30", title: AGING_LABEL["1-30"] },
  { key: "d31to60", title: AGING_LABEL["31-60"] },
  { key: "d61to90", title: AGING_LABEL["61-90"] },
  { key: "d90plus", title: AGING_LABEL["90+"] },
  { key: "oldestDue", title: "Oldest due" },
  { key: "invoices", title: "Invoices" },
];
const CUSTOMER_VIEW = { scope: CUSTOMER_SCOPE, defaults: CUSTOMER_COLUMNS.map((c) => c.key) };

/** By customer's model. `nameOf`: the users' names, so the Filter panel finds a Sales Owner by the name the list shows. */
export function customerTable(nameOf: NameOf = noNames): TableModel<CustomerRow, CustomerCheck> {
  const m = tableModel<CustomerRow, CustomerCheck>({
    scope: CUSTOMER_SCOPE,
    columns: CUSTOMER_COLUMNS,
    first: "customer",
    checks: CUSTOMER_CHECKS,
    checksTitle: "Show only",
    cellText: (c, key) => customerCellText(c, key, nameOf),
    passesCheck: (c, check) => (check === "over_limit" ? isOverLimit(c.limit ?? undefined) : c.d61to90 + c.d90plus > 0),
  });
  // One stable view, so the saved columns are read once.
  return { ...m, view: CUSTOMER_VIEW };
}
