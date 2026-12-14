import dayjs from "dayjs";
import type { DocumentItem } from "@/hooks/useCustomerDocuments";
import type { NoteItem } from "@/hooks/useCustomerNotes";
import type { ContactItem } from "@/hooks/useCustomerContacts";
import type { CustomerItem } from "@/hooks/useCustomers";
import { businessToday, formatDate } from "@/lib/date";
import { getNaceInfo, isNewCompany, parseNaceCodes } from "./companyAnalysis";
import { daysSince } from "./customerDates";
import { summarizeInvoices, unconvertedReason, type CustomerLedger } from "./customerInvoices";
import type { Rates } from "@/lib/fx";
import { fmtMoney, roundCents } from "./customerMoney";

// What on a customer needs somebody's attention right now, for the "Needs attention" list of the Overview.
// Only the customer itself: shipment deadlines (VGM, SI, cut-offs…) and quote validity belong to Shipments and Sales.
// One pure function over data the page has already loaded, so the rules can be read and tested in one place.

// The thresholds the product owner approved.
export const ATTENTION_RULES = {
  // More days than this since the last logged interaction counts as "no contact".
  noContactDays: 30,
  // Document types every customer is expected to have on file.
  requiredDocumentTypes: ["Power of attorney", "Contract"],
} as const;

// The Sales owner select in the page header, which the "No sales owner" row opens.
export const SALES_OWNER_FIELD_ID = "customer-sales-owner";

export type AttentionSeverity = "critical" | "warning";

export interface AttentionItem {
  key: string;
  severity: AttentionSeverity;
  // The bold lead of the row: a count or a short finding.
  title: string;
  // Finishes the line.
  detail: string;
  // Right-aligned extra, e.g. an amount.
  meta?: string;
  // Where the row leads: `tab` is a tab of the customer page, `field` the id of a click-to-edit field on the
  // Overview, which the row scrolls to and opens. At most one of them is set; with neither the row is not clickable.
  tab?: string;
  field?: string;
}

export interface AttentionInput {
  customer: CustomerItem;
  // What the customer owes: the issued invoices as Accounts Receivable reads them, and the rows typed by hand.
  ledger: CustomerLedger;
  // The business day (Prague) a typed row's due day is compared with; today's when not given.
  today?: string;
  contacts: ContactItem[];
  documents: DocumentItem[];
  notes: NoteItem[];
  // Today's exchange rates: invoices in another currency are compared with the limit in the customer's currency.
  rates: Rates;
  // Today's rates could not be loaded, so `rates` knows only CZK.
  ratesUnavailable?: boolean;
  // The invoices could not be loaded, so `ledger` is empty: nothing overdue is not known then.
  invoicesUnavailable?: boolean;
  // The viewer's clock in milliseconds, for the contact and company-age rules; given explicitly in tests.
  now?: number;
  /** Whether the reader may change the sales owner and the credit limit (a manager); taken as yes when left out. */
  canManage?: boolean;
}

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

function contactItem(notes: NoteItem[], now: number): AttentionItem | null {
  if (notes.length === 0) {
    return {
      key: "no-interaction",
      severity: "warning",
      title: "No interaction logged",
      detail: "Nothing has been recorded with this company yet.",
      tab: "communication",
    };
  }
  // The API sends notes newest first, but the newest is picked by its own date, so the order is not relied on.
  let newest: NoteItem | null = null;
  let newestTime = -Infinity;
  for (const note of notes) {
    // An unreadable date gives NaN, which compares false, so such a note is never picked.
    const time = note.createdAt ? dayjs(note.createdAt).valueOf() : NaN;
    if (time > newestTime) {
      newest = note;
      newestTime = time;
    }
  }
  const days = newest ? daysSince(newest.createdAt, now) : null;
  if (!newest || days === null || days <= ATTENTION_RULES.noContactDays) return null;
  return {
    key: "no-contact",
    severity: "warning",
    title: `No contact for ${plural(days, "day")}`,
    detail: `Last: ${newest.type || "Note"} on ${formatDate(newest.createdAt)}.`,
    tab: "communication",
  };
}

const documentTypeKey = (type: string) => type.trim().toLowerCase();

// Everything that needs attention, most serious first: all critical items, then all warnings,
// each group in a fixed order of rules.
export function buildCustomerAttention(input: AttentionInput): AttentionItem[] {
  const { customer, ledger, today = businessToday(), contacts, documents, notes, rates, ratesUnavailable = false, invoicesUnavailable = false, now = Date.now(), canManage = true } = input;
  const { creditLimit, currency } = customer;
  const items: AttentionItem[] = [];
  // A supplier only is no customer: no owner, credit, customer papers or prepayment advice is asked of it
  // (supplierAttention has its own rules). What it owes us is still said, from the invoices.
  const isCustomer = customer.roles.includes("customer");

  // Critical.
  // The same summary the Finance tab shows (one truth with Accounts Receivable), so the count and the amount match
  // its Overdue tile.
  const summary = summarizeInvoices(ledger, { currency, rates }, today);
  if (summary.overdueCount > 0) {
    // 0 when every overdue invoice was only marked so by hand (no due date, or one not passed yet).
    const oldestDays = summary.oldestOverdueDays;
    items.push({
      key: "invoices-overdue",
      severity: "critical",
      title: `${plural(summary.overdueCount, "invoice")} overdue`,
      detail: oldestDays > 0 ? `Oldest is ${plural(oldestDays, "day")} past due.` : "Marked overdue.",
      meta: fmtMoney(summary.overdueAmount, currency),
      tab: "finance",
    });
  }

  // Compared in whole cents, as the Credit card does: a sum of invoices can land a hair above the limit
  // and would otherwise read "0 over".
  const overLimit = roundCents(summary.outstanding - creditLimit);
  if (creditLimit > 0 && overLimit > 0) {
    items.push({
      key: "credit-limit",
      severity: "critical",
      title: "Credit limit exceeded",
      detail: `Outstanding is ${fmtMoney(overLimit, currency)} over the ${fmtMoney(creditLimit, currency)} limit.`,
      tab: "finance",
    });
  }

  // Warnings.
  // Invoices that could not be loaded are not "nothing overdue": the checks above had nothing to go on.
  if (invoicesUnavailable) {
    items.push({
      key: "invoices-not-checked",
      severity: "warning",
      title: "Invoices not checked",
      detail: "The invoices could not be loaded, so overdue invoices and the credit limit are not checked.",
      tab: "finance",
    });
  }

  // Invoices in a currency without a ČNB rate can't be added to the outstanding sum, so the credit-limit
  // check above leaves them out; that is said, not hidden - and why: ČNB has no rate, or today's rates
  // could not be loaded.
  if (summary.unconverted.length > 0) {
    items.push({
      key: "invoices-not-counted",
      severity: "warning",
      title: "Invoices not counted",
      detail: `${unconvertedReason(summary.unconverted, ratesUnavailable, { currency, rates })}; the open invoices in ${summary.unconverted.map((u) => u.currency).join(", ")} are left out of the outstanding sum and the credit check.`,
      meta: summary.unconverted.map((u) => fmtMoney(u.amount, u.currency)).join(" + "),
      tab: "finance",
    });
  }

  // An owner is a user; a name typed before owners were users counts as none, but is named so it can be found.
  if (isCustomer && !customer.salesOwnerUserId) {
    const typed = customer.salesOwner.trim();
    items.push({
      key: "no-sales-owner",
      severity: "warning",
      title: "No sales owner",
      // The field is locked for anyone but a manager: the row then says whom to ask and opens nothing.
      detail: canManage
        ? typed
          ? `“${typed}” is not linked to a user. Pick one at the top of the page.`
          : "Assign one at the top of the page."
        : typed
          ? `“${typed}” is not linked to a user. A manager picks one: ask one to.`
          : "A manager assigns one: ask one to.",
      ...(canManage ? { field: SALES_OWNER_FIELD_ID } : {}),
    });
  }

  if (contacts.length === 0) {
    items.push({
      key: "no-contact-person",
      severity: "warning",
      title: "No contact person",
      detail: "Add who to call or write to at this company.",
      tab: "contacts",
    });
  }

  if (isCustomer && !(creditLimit > 0)) {
    items.push({
      key: "no-credit-limit",
      severity: "warning",
      title: "No credit limit",
      detail: canManage ? "Set how much this customer may owe." : "A manager sets the credit limit: ask one to.",
      tab: "finance",
    });
  }

  const typesOnFile = new Set(documents.map((document) => documentTypeKey(document.type)));
  const missingTypes = ATTENTION_RULES.requiredDocumentTypes.map(documentTypeKey).filter((type) => !typesOnFile.has(type));
  if (isCustomer && missingTypes.length > 0) {
    items.push({
      key: "documents-missing",
      severity: "warning",
      title: "Missing documents",
      detail: `No ${missingTypes.join(" or ")} on file.`,
      tab: "documents",
    });
  }

  const contact = contactItem(notes, now);
  if (contact) items.push(contact);

  if (isCustomer && isNewCompany(customer.registrationDate, now)) {
    items.push({
      key: "new-company",
      severity: "warning",
      title: "New company",
      detail: "Registered less than 2 years ago — consider prepayment terms.",
    });
  }

  // A risk level or industry set by hand (company analysis) wins over the one read from the NACE codes.
  const { primary } = getNaceInfo(parseNaceCodes(customer.nace));
  const risk = customer.riskLevel || primary?.risk || "";
  if (isCustomer && risk === "High") {
    const industry = customer.industry.trim() || primary?.label || "";
    items.push({
      key: "high-risk-industry",
      severity: "warning",
      title: customer.riskLevel ? "High risk" : "High-risk industry",
      detail: `${industry ? `${industry} — ` : ""}review before extending credit.`,
    });
  }

  return items;
}
