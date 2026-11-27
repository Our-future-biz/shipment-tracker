// Phase 6 B: haulier invoices (the haulier's bill for trips and partner deliveries), matched
// exactly against what we expect to pay, and the VAT bank-account check (ručení za DPH).

export type HaulierInvoiceStatus = "DRAFT" | "MATCHED" | "NEEDS_APPROVAL" | "APPROVED" | "BLOCKED" | "REJECTED";
export type HaulierInvoiceTargetKind = "TRIP" | "PARTNER_LEG";

export interface HaulierInvoiceLine {
  id: string;
  /** ref: the trip ref (LCZ…) or "TCZ… partner delivery" */
  target: { kind: HaulierInvoiceTargetKind; id: string; ref: string };
  /** The target's cost less what is claimed against the haulier */
  expected: number;
  claimed: number;
  invoiced: number;
  /** invoiced − expected */
  difference: number;
  currency: "CZK" | "EUR";
  note: string;
}

export interface HaulierInvoice {
  id: string;
  haulierCustomerId: string;
  haulierName: string;
  invoiceNumber: string;
  /** YYYY-MM-DD */
  issueDate: string;
  /** Our due date: the day we received it plus the haulier's agreed payment days (Owl Council 3, D12) */
  dueDate: string | null;
  /** The day we received the invoice (null on one entered before it was asked) */
  receivedOn: string | null;
  /** The due date printed on the invoice */
  statedDueDate: string | null;
  /** The invoice asks for payment sooner than our agreed days from receipt (said, never a hold); null otherwise */
  dueDateNote: string | null;
  /** Datum uskutečnění zdanitelného plnění */
  duzp: string | null;
  currency: "CZK" | "EUR";
  totalNet: number;
  vatAmount: number;
  totalGross: number;
  /** As on the invoice, normalised "123456789/0800" (a CZ IBAN is shown so too) or an IBAN */
  bankAccount: string;
  /** Against the haulier profile (manual list for now) */
  bankAccountCheck: { published: boolean | null; checkedAt: string | null; note: string };
  lines: HaulierInvoiceLine[];
  /** totalNet − Σ expected */
  difference: number;
  status: HaulierInvoiceStatus;
  /** Why payment may not be approved (BLOCKED); nobody can override these */
  blockReasons: string[];
  /** Why an exact match was not approved automatically (NEEDS_APPROVAL): a recent bank-account change, the same user, a repriced trip; a manager decides */
  holdReasons: string[];
  /**
   * An approved invoice not paid yet: why it may not be paid today, worked out now (Owl Council 3, D14
   * (a), H1) - the haulier's VAT status or account changed since the approval, or its VAT register check
   * is more than 7 days old. [] otherwise.
   */
  payReasons: string[];
  approval: { byName: string; at: string; reason: string } | null;
  /** Who rejected it (REJECTED), when and why; null otherwise */
  rejection: { byName: string; at: string; reason: string } | null;
  /** When it was paid (YYYY-MM-DD), who noted it and when; null while unpaid. Only an approved invoice is paid. */
  payment: { paidOn: string; byName: string; at: string } | null;
  /**
   * False for an approved invoice not paid here that was approved before payments were noted in this system
   * (Council Review 5, K2): it may have been paid already, so What we owe lists it apart instead of counting it.
   */
  paymentTracked: boolean;
  fileName: string | null;
  createdAt: string;
  createdBy: string;
  version: number;
}

/** How many invoices are in each status, over every invoice (an open one's status as worked out now). */
export interface HaulierInvoiceCounts {
  DRAFT: number;
  MATCHED: number;
  NEEDS_APPROVAL: number;
  APPROVED: number;
  BLOCKED: number;
  REJECTED: number;
}

/**
 * An approved invoice not noted as paid, as the Customer Database's What we owe reads it (Council Review 5, C-1):
 * no lines, only what is owed and when.
 */
export interface UnpaidHaulierInvoice {
  id: string;
  invoiceNumber: string;
  /** YYYY-MM-DD */
  issueDate: string;
  dueDate: string | null;
  /** With VAT */
  totalGross: number;
  currency: "CZK" | "EUR";
  /** False when it was approved before payments were noted here: it may have been paid already (K2) */
  paymentTracked: boolean;
}

/** A line as entered: the trip or partner delivery and what the haulier invoiced for it. */
export interface HaulierInvoiceLineInput {
  targetKind: HaulierInvoiceTargetKind;
  targetId: string;
  invoiced: number;
  note: string;
}

export interface HaulierInvoiceInput {
  haulierCustomerId: string;
  invoiceNumber: string;
  issueDate: string;
  /** The due date printed on the invoice; ours counts the agreed days from receivedOn */
  dueDate: string | null;
  /** The day we received the invoice (YYYY-MM-DD; today when not given) */
  receivedOn?: string | null;
  duzp: string | null;
  currency: "CZK" | "EUR";
  totalNet: number;
  vatAmount: number;
  totalGross: number;
  bankAccount: string;
  /** The copy of the invoice (PDF or photo, 10 MB): no payment is approved without it */
  fileName?: string;
  fileBase64?: string;
  lines: HaulierInvoiceLineInput[];
}

/** A trip or partner delivery of a haulier that may be invoiced. */
export interface HaulierInvoiceCandidate {
  kind: HaulierInvoiceTargetKind;
  id: string;
  ref: string;
  /** YYYY-MM-DD: the trip's planned pick-up / the delivery day */
  date: string;
  expected: number;
  claimed: number;
  currency: "CZK" | "EUR";
  /** Already on another invoice that is not rejected (and not approved yet) */
  alreadyInvoiced: boolean;
}

/**
 * A haulier invoice as Finance → Accounts Payable reads it (read only: every action stays in Trucking). The status
 * and block reasons are as Trucking shows them, an open invoice's worked out now; no lines, only what they add up to.
 */
export interface HaulierInvoiceFact {
  id: string;
  haulierCustomerId: string;
  haulierName: string;
  invoiceNumber: string;
  /** YYYY-MM-DD (always set on a Trucking invoice) */
  issueDate: string | null;
  dueDate: string | null;
  /** Datum uskutečnění zdanitelného plnění */
  duzp: string | null;
  currency: "CZK" | "EUR";
  net: number;
  vat: number;
  /** With VAT */
  gross: number;
  status: HaulierInvoiceStatus;
  /** Why payment may not be approved (BLOCKED) */
  blockReasons: string[];
  /** An approved invoice not paid yet: why it may not be paid today (Owl Council 3, H1); [] otherwise */
  payReasons: string[];
  /** ISO time; null until approved */
  approvedAt: string | null;
  approvedBy: string;
  /** ISO time; null unless rejected */
  rejectedAt: string | null;
  rejectReason: string;
  /** YYYY-MM-DD; null while unpaid */
  paidOn: string | null;
  paidBy: string;
  /** What its lines claim against the haulier, in all (0 if nothing) */
  claimed: number;
  /** The trips (LCZ…) and partner deliveries (TCZ…) its lines bill */
  refs: string[];
  /** ISO time */
  createdAt: string;
}
