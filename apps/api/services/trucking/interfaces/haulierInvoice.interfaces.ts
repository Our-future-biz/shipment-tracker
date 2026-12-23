// Phase 6 B: haulier invoices (the haulier's bill for trips and partner deliveries), matched
// exactly against what we expect to pay, and the VAT bank-account check (ručení za DPH).

import type { DifferenceDecision } from "../lib/differenceDecision";
export type { DifferenceAction, DifferenceDecision } from "../lib/differenceDecision";

export type HaulierInvoiceStatus = "DRAFT" | "MATCHED" | "NEEDS_APPROVAL" | "APPROVED" | "BLOCKED" | "REJECTED";
export type HaulierInvoiceTargetKind = "TRIP" | "PARTNER_LEG";
/** An invoice, or the haulier's credit note to one of its approved invoices (Owl Council 3, F4 · H4 · F7). */
export type HaulierInvoiceKind = "INVOICE" | "CREDIT_NOTE";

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
  /**
   * A CZK line against a trip or delivery priced in EUR (Owl Council 3, F7): what was expected in EUR, and the ČNB rate of
   * the DUZP (the issue day without one) it was turned into CZK at; it matches within 1 CZK of rounding. null otherwise.
   */
  price: { currency: "CZK" | "EUR"; expected: number; rate: number } | null;
}

export interface HaulierInvoice {
  id: string;
  haulierCustomerId: string;
  haulierName: string;
  /** An invoice's number, or a credit note's */
  invoiceNumber: string;
  /**
   * An invoice, or a credit note giving back part of an approved one (its amounts positive: what it gives back).
   * A credit note is never blocked by the VAT register (nothing is paid on it); approved, it lowers the real cost.
   */
  kind: HaulierInvoiceKind;
  /**
   * A credit note's invoice; null for an invoice. With where it stands: its stored status and the day it was paid (null:
   * not paid). Status null where it was not read (a job's list of haulier invoices, which does not show it).
   */
  creditsInvoice: { id: string; invoiceNumber: string; status: HaulierInvoiceStatus | null; paidOn: string | null } | null;
  /** An invoice's credit notes that are not rejected, oldest first ([] for a credit note) */
  creditNotes: { id: string; invoiceNumber: string; status: HaulierInvoiceStatus; totalNet: number; currency: "CZK" | "EUR" }[];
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
  /**
   * An approved invoice: what the haulier owes back per trip or delivery for a claim accepted in the job's claims
   * file after the approval, less the credit notes given (Owl Council 3, D15). [] when nothing is owed.
   */
  creditOwed: { ref: string; amount: number; currency: "CZK" | "EUR" }[];
  approval: { byName: string; at: string; reason: string } | null;
  /** What the approving manager did with the part above the expected cost (Owl Council 3, F8); null = nothing was above */
  differenceDecision: DifferenceDecision | null;
  /** When it was last exported to Pohoda (Owl Council 3, D13) - or marked "Entered in Pohoda by hand"; null = never */
  pohodaExportedAt: string | null;
  /** Marked "Entered in Pohoda by hand" by a manager, with the reason (Review 3 R3A-3): no export carries it; null = not marked */
  pohodaByHand: PohodaByHand | null;
  /** Who rejected it (REJECTED), when and why; null otherwise */
  rejection: { byName: string; at: string; reason: string } | null;
  /** When it was paid (YYYY-MM-DD), who noted it and when; null while unpaid. Only an approved invoice is paid. */
  payment: {
    paidOn: string;
    byName: string;
    at: string;
    /** The bank statement it was read back from, in words (Owl Council 4, step 8); null = noted by hand */
    bank: string | null;
    /** Why a manager noted it although something was against paying it; null when nothing was, and in the list of invoices (one invoice's own answer reads it) */
    reason: string | null;
  } | null;
  /**
   * Days past our due date today, of an approved invoice we still owe; 0 = not overdue. A credit note has nothing to
   * pay, and one whose payment is not tracked here may have been paid: neither is ever overdue.
   */
  daysOverdue: number;
  /**
   * False for an approved invoice not paid here that was approved before payments were noted in this system
   * (Council Review 5, K2): it may have been paid already, so What we owe lists it apart instead of counting it.
   */
  paymentTracked: boolean;
  fileName: string | null;
  createdAt: string;
  createdBy: string;
  version: number;
  /** What the reader may do with it (the API decides again on every request) */
  permissions: HaulierInvoicePermissions;
}

/** What the reader of a haulier invoice or credit note may do with it. */
export interface HaulierInvoicePermissions {
  /** A manager none of the four-eyes rules stops, and the document waits for approval (NEEDS_APPROVAL or BLOCKED): Approve… is offered */
  canApprove: boolean;
  /**
   * Why the reader may not approve it, the sentence the API refuses them with: not a manager, or four eyes - who entered
   * or saved it, who last changed the haulier's bank accounts, who gave up a claim on its trips in the job's claims file.
   * Null when none of these stops them; a block or hold of the document itself is in blockReasons / holdReasons.
   */
  approveRefusal: string | null;
}

/**
 * What the list can be narrowed to besides a status (Council Outlay 16, step 5), always approved ones. toPay: invoices
 * we still owe; overdue: those past our due date; notInPohoda: documents that never went to Pohoda.
 */
export type HaulierInvoiceStoredView = "toPay" | "overdue" | "notInPohoda";
/** creditOwed: a credit note is still owed on it, worked out from the claims, so it is not counted with the others. */
export type HaulierInvoiceView = HaulierInvoiceStoredView | "creditOwed";

/** How many invoices are in each view, over every invoice. */
export interface HaulierInvoiceViewCounts {
  toPay: number;
  overdue: number;
  notInPohoda: number;
}

/** What Trucking's haulier invoices ask of a manager on one job, as Trucking → Managers → Money judges them (Council Outlay 16, D19). */
export interface JobHaulierInvoices {
  shipmentId: string;
  /** Approved, not paid and past our due date */
  overdue: number;
  /** Fail the VAT register check: nobody can approve them until that is put right */
  blocked: number;
  /** Waiting for approval long enough to be asked about, or due soon */
  toApprove: number;
  /** …of those, due so soon that it is urgent */
  toApproveUrgent: number;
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
  /** A credit note not settled yet: what it gives back (totalGross is then below 0) */
  creditNote: boolean;
  /** The invoice a credit note gives part of back; null on an invoice */
  creditsInvoiceId: string | null;
}

/**
 * A haulier invoice or credit note as Invoicing matches a bank statement's money out to it (Owl Council 4, step 8:
 * payments read back). `state`: to_pay = approved and not paid; not_approved = still open, so nothing should have been
 * paid on it; by_hand = noted as paid by hand; from_bank = noted as paid from a bank entry other than those asked
 * about (another entry naming it may pay it a second time); noted = paid by one of the entries asked about.
 */
export interface BankPayableDocument {
  id: string;
  invoiceNumber: string;
  haulierCustomerId: string;
  haulierName: string;
  creditNote: boolean;
  issueDate: string;
  dueDate: string | null;
  /** With VAT, always positive (a credit note's is taken off) */
  totalGross: number;
  currency: "CZK" | "EUR";
  bankAccount: string;
  state: "to_pay" | "not_approved" | "by_hand" | "from_bank" | "noted";
  paidOn: string | null;
  paidBy: string;
  bankEntryId: string | null;
  /** Noted as paid from a bank statement: which one, in words ("Bank statement november.xml"); "" otherwise */
  paidFrom: string;
  version: number;
}

/**
 * What a bank statement's money out names a document by, for Trucking to hand over the documents paid from a bank entry
 * that a payment names again, whenever they were paid (Invoicing's lib/haulierBankMatch namesIn). Bounded by the
 * entries: each gives its variable symbol and at most a few numbers of its texts.
 */
export interface BankDocumentNames {
  /** Symbols, looked up on any account (Invoicing asks the payee to agree): digits, without leading zeros, at most ten */
  symbols: string[];
}

/** An entry of a bank statement (money out) as Invoicing hands it over to be noted as a payment of haulier invoices. */
export interface BankPaymentEntry {
  id: string;
  amount: number;
  currency: string;
  /** The day the bank booked it (YYYY-MM-DD): the day paid */
  day: string;
  /** The account the money went to, as the bank writes it; "" when the bank did not say */
  account: string;
  /** Which statement, in words: "Bank statement november.xml" */
  text: string;
}

/**
 * A haulier's credit note, typed from its paper, against one of its approved invoices (Owl Council 3, F4 · H4 · F7).
 * Its amounts are what it gives back (positive); its currency and bank account are the invoice's.
 */
export interface HaulierCreditNoteInput {
  /** The credit note's own number */
  invoiceNumber: string;
  issueDate: string;
  /** The day we received it (YYYY-MM-DD; today when not given) */
  receivedOn?: string | null;
  duzp: string | null;
  totalNet: number;
  vatAmount: number;
  totalGross: number;
  /** Its copy (PDF or photo, 10 MB): no credit note is approved without it */
  fileName?: string;
  fileBase64?: string;
  /** Each trip or delivery of the invoice it gives back on, with how much (`invoiced`) */
  lines: HaulierInvoiceLineInput[];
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
  /** Accepted in the job's claims file: taken off the expected cost */
  claimed: number;
  /** A claim open in the job's claims file (Owl Council 3, D15): an invoice with it waits until it is answered */
  claimOpen: number;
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
  /** A credit note gives back part of an approved invoice: its net, VAT and gross are below 0 */
  kind: HaulierInvoiceKind;
  /** A credit note's invoice number; "" for an invoice */
  creditsInvoiceNumber: string;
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
  /** False for an approved invoice from before payments were noted here: it may have been paid */
  paymentTracked: boolean;
  /** Days past our due date, as Trucking shows it: only an approved invoice we still owe */
  daysOverdue: number;
  /** What its lines claim against the haulier, in all (0 if nothing) */
  claimed: number;
  /** The trips (LCZ…) and partner deliveries (TCZ…) its lines bill */
  refs: string[];
  /** ISO time */
  createdAt: string;
}

/** A document the export to Pohoda left out, and why (Owl Council 3, D13). */
export interface PohodaExportSkipped {
  invoiceNumber: string;
  haulierName: string;
  kind: "INVOICE" | "CREDIT_NOTE";
  reason: string;
}

/** An export of approved haulier invoices to Pohoda, with its file (Owl Council 3, D13). */
export interface HaulierPohodaExport {
  exportId: string;
  fileName: string;
  /** The file, Windows-1250 bytes as base64 */
  contentBase64: string;
  contentType: string;
  from: string;
  to: string;
  documents: number;
  invoices: number;
  creditNotes: number;
  /** Of the documents, those with a DUZP before `from` that had never been exported (approved after their month's file was made; Test Council S11-04) */
  earlier: number;
  skipped: PohodaExportSkipped[];
  warnings: string[];
}

/** An approved invoice or credit note that is in no export to Pohoda yet (Test Council S11-04). */
export interface PohodaNotExported {
  id: string;
  invoiceNumber: string;
  haulierName: string;
  kind: "INVOICE" | "CREDIT_NOTE";
  /** Its DUZP, the issue day without one (YYYY-MM-DD): the day an export's period goes by */
  day: string;
}

/** An export as the list shows it. */
export interface HaulierPohodaExportItem {
  id: string;
  at: string;
  by: string;
  from: string;
  to: string;
  documents: number;
  fileName: string;
  /** The documents it could not put in the file, with why: entered in Pohoda by hand (Review 3 R3A-3) */
  skipped: PohodaExportSkipped[];
}

/** A manager's mark that an approved document was entered in Pohoda by hand (Review 3 R3A-3). */
export interface PohodaByHand {
  by: string;
  reason: string;
}
