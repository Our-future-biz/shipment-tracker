// Finance → Accounts Receivable → Bank statements (step 7): what the endpoints answer. A statement's file is never
// kept, only what was read from it (fileKept is always false: the screen says so).

export type BankEntryStatusWord = "proposed" | "no_match" | "confirmed" | "ignored" | "not_incoming";

export interface BankStatementCounts {
  /** Money in still to be decided (proposed + no match) */
  toDecide: number;
  proposed: number;
  noMatch: number;
  confirmed: number;
  ignored: number;
  notIncoming: number;
  /**
   * Money out that seems to pay haulier invoices and waits for a manager (Owl Council 4, step 8); 0 when Trucking could
   * not be read. On a statement's page: all of its own. In the list: only its money out of the last 60 days (booked, else
   * valued), of the company's newest 5,000 entries of money out - an older statement counts 0 there (hauliersCapped)
   */
  hauliersToDecide: number;
  /** Entries of this file that were read before from another file (shown under this one, decided there) */
  seenBefore: number;
}

export interface BankStatementSummary {
  id: string;
  fileName: string;
  /** e.g. camt.053 */
  format: string;
  /** The statement's own id (Stmt/Id; several joined when the file holds more than one) */
  statementRef: string;
  accountIban: string;
  currency: string;
  fromDate: string | null;
  toDate: string | null;
  /** Booked entries in the file */
  entries: number;
  importedBy: string;
  importedAt: string;
  counts: BankStatementCounts;
}

/** An invoice the entry may pay, as it is now (re-worked whenever the statement is opened). */
export interface BankEntryCandidateItem {
  invoiceId: string;
  number: string;
  customer: string;
  jobNumber: string;
  leftToPay: number;
  currency: string;
  dueDate: string;
  reasons: string[];
  score: number;
  /** The receivable's version: sent back as receivableVersion on confirm */
  version: number;
}

export interface BankEntryAllocationItem {
  invoiceId: string;
  number: string;
  amount: number;
  paymentId: string;
  /** The payment was taken back on the invoice since: it no longer counts, and the entry may be confirmed again for it */
  takenBack: boolean;
}

/** A haulier's invoice or credit note money out may have paid, as Trucking has it now. */
export interface BankEntryHaulierDocument {
  id: string;
  number: string;
  haulier: string;
  creditNote: boolean;
  dueDate: string | null;
  /** With VAT; a credit note's is taken off the payment */
  total: number;
  currency: string;
  /** Why it was proposed */
  reasons: string[];
  /** Noted as paid: the day and who noted it */
  paidOn: string | null;
  paidBy: string;
  /** Noted as paid from a bank statement: which one, in words ("Bank statement november.xml"); "" when by hand or not paid */
  paidFrom: string;
  /** The invoice's version: sent back on confirm */
  version: number;
}

/** Money out as a payment of haulier invoices. What is paid is kept in Trucking, on the invoice; this is how it stands now. */
export interface BankEntryHaulierItem {
  /**
   * noted: the payment of `noted`; waiting: a manager confirms; by_hand: `byHand` were noted as paid by hand already;
   * from_bank: what it names (`fromBank`) was noted as paid from another bank entry already - it may be paid twice;
   * none: nothing of a haulier's
   */
  state: "noted" | "waiting" | "by_hand" | "from_bank" | "none";
  candidates: BankEntryHaulierDocument[];
  /** The candidates that fit the payment best (ids): ticked for the manager to check */
  suggested: string[];
  /** Named in the payment but not approved in Trucking: they should not have been paid yet */
  notApproved: BankEntryHaulierDocument[];
  byHand: BankEntryHaulierDocument[];
  /** Named in the payment, and noted as paid from another bank entry already (`paidFrom` says which statement) */
  fromBank: BankEntryHaulierDocument[];
  noted: BankEntryHaulierDocument[];
}

export interface BankStatementEntryItem {
  id: string;
  /** The bank's reference of the entry (with the account): the bank reference on the payments noted from it */
  entryKey: string;
  bookingDate: string | null;
  valueDate: string | null;
  amount: number;
  currency: string;
  credit: boolean;
  variableSymbol: string;
  constantSymbol: string;
  specificSymbol: string;
  endToEndId: string;
  counterpartyName: string;
  counterpartyAccount: string;
  message: string;
  status: BankEntryStatusWord;
  /** For an open entry: worked out now; for a decided one: as they were when it was read */
  candidates: BankEntryCandidateItem[];
  allocations: BankEntryAllocationItem[];
  /** Money out only, and only when Trucking was read; null otherwise */
  haulier: BankEntryHaulierItem | null;
  /**
   * Confirmed: the amount not put on any invoice (an overpayment, money for something else). Reopened: what is free to
   * confirm again (the entry's amount less its payments not taken back).
   */
  unallocated: number;
  /**
   * Confirmed before, and a payment it noted was taken back since: shown as to decide again (status proposed or
   * no_match, candidates worked out for what is free) - a manager confirms it again or sets the rest aside.
   */
  reopened: boolean;
  decidedAt: string | null;
  decidedBy: string;
  decisionReason: string;
  version: number;
  /** Read first from another file (and decided there, if it was): that statement */
  firstReadIn: { statementId: string; fileName: string } | null;
}

export interface BankStatementDetailResponse {
  statement: BankStatementSummary;
  entries: BankStatementEntryItem[];
  /** A manager: may confirm and set aside */
  canAct: boolean;
  /** The file itself is not kept, only what was read from it */
  fileKept: boolean;
  /** More invoices are owed than the matching looked at (2000): an invoice may be missing from the candidates */
  candidatesCapped: boolean;
  /** False: there is money out and Trucking could not be read just now, so nothing says whether it paid haulier invoices */
  hauliersRead: boolean;
  /** More haulier invoices wait than the matching looked at */
  hauliersCapped: boolean;
  today: string;
}

export interface BankStatementListResponse {
  statements: BankStatementSummary[];
  /** False: Trucking could not be read just now, so hauliersToDecide is not known */
  hauliersRead: boolean;
  /**
   * More money out of the last 60 days than the list counted (5,000 entries), or more haulier invoices wait than the
   * matching looked at: a statement's hauliersToDecide may be too low - its own page counts all of them
   */
  hauliersCapped: boolean;
  canAct: boolean;
}
