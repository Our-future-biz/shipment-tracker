import type { MaxLen } from "encore.dev/validate";

/** Where else the supplier invoice is that a line's save put the line on, to warn of it. Set by a line's save only. */
export interface InvoiceElsewhere {
  /**
   * The other jobs and master jobs on it: job numbers, and a master job's number, or "a Master Job" from a job. Two
   * different invoices given one number by mistake would be approved and paid as one.
   */
  invoiceAlsoOn?: string[];
  /**
   * The same of the supplier's other invoice of this number, when one is linked to the supplier and the other is under a
   * name typed by hand: one invoice may be booked twice.
   */
  invoiceTwiceOn?: string[];
}

export interface InvoiceCostItem extends InvoiceElsewhere {
  id: string;
  shipmentId: string;
  category: string;
  description: string;
  estQty: string | null;
  estAmount: string | null;
  estCurrency: string;
  realQty: string | null;
  realAmount: string | null;
  realCurrency: string;
  /** what the quantity counts ("km", "pallet"); "" = a charge counted as a whole */
  unit: string;
  invoiceNumber: string;
  received: boolean;
  /** when Received was ticked (ISO), null while not received */
  receivedAt: string | null;
  /** the day the received invoice was paid (yyyy-mm-dd), "" while unpaid */
  paidOn: string;
  /** who noted it paid (e-mail) and when (ISO); "" / null while unpaid or for a payment noted before they were kept */
  paidBy: string;
  paidAt: string | null;
  vendor: string;
  /** the haulier the cost is owed to (a Customer Database company), or null */
  haulierId: string | null;
  /** the supplier `vendor` names when it was picked from the Customer Database; null for a vendor only typed */
  supplierCustomerId: string | null;
  /** The supplier invoice (Finance → Accounts Payable) the line is on; null for a line with no invoice number yet. Its payment is noted there. */
  supplierInvoiceId: string | null;
  /**
   * On a billed shipment: the line's real cost came after the billing, on a supplier invoice not yet approved or
   * paid, so it can still be put right on the job (mock council M1; lib/billedLock). Set by the job's costs read only.
   */
  lateRealCostOpen?: boolean;
  /**
   * A quote's estimate whose charge has come at its real cost from the master job (sourceMasterJobRef): it stays to be
   * seen and no longer counts (lib/jobCostTotals replacedEstimates). Set by the job's costs read only.
   */
  replacedByMasterJob?: boolean;
  /**
   * A master job's share the split sells on to the customer by itself (its line's chargeOn): Copy from buying leaves it.
   * Set by the job's costs read only.
   */
  chargedOn?: boolean;
  /** The collectable under Selling this line owes on to the handling agent: no cost of ours, outside the job's profit. */
  collectedSellingId?: string;
  /** With collectedSellingId, set by the job's costs read only: whether the consignee has paid what is owed on. */
  collected?: CollectedState;
  /** Made from the handling agent's own charge to us, once a manager accepted it. */
  fromAgent?: boolean;
  /** That charge was agreed once the shipment was invoiced to its customer: expected until the agent's invoice comes, and a manager can take it off while none is in. */
  afterInvoicing?: boolean;
  sortOrder: number;
  /** The Trucking consignment / trip the row was pushed from ("trucking:trip:<id>"); null otherwise. Read-only then. */
  sourceTruckingRef: string | null;
  /** The master job's line this row is the shipment's share of ("master:<id>:<line>"); null for others. Read-only. */
  sourceMasterJobRef: string | null;
  /** The sales quote the row was copied from; "" for a row entered by hand. Its category, description and estimate are the quote's then, and it is not deleted. */
  sourceQuoteNumber: string;
}

/** How far a collectable is: on no open invoice, on one the consignee has not paid in full, or on one with nothing left to pay. */
export interface CollectedState {
  state: "not_billed" | "open" | "paid";
  /** The consignee's invoice; "" for none. */
  invoiceNumber: string;
}

/** What a handling agent agreed for one line of its booking. */
export interface AgreedAgentCharge {
  type: "revenue" | "collectable";
  what: string;
  amount: number;
  currency: string;
}

/** An agreed amount one of us changed on the job since: what was agreed, and what the line is now (null: taken off). */
export interface AgentLineChange extends AgreedAgentCharge {
  now: number | null;
  nowCurrency: string;
  changedAt: string;
}

/** Selling cost line of the Costs Breakdown (mockup: #sellTable) */
export interface SellingCostItem {
  id: string;
  shipmentId: string;
  category: string;
  description: string;
  customer: string;
  qty: string | null;
  amount: string | null;
  currency: string;
  invoice: boolean;
  sourceBuyId: string | null;
  /** The sales quote the row was copied from; "" for any other row. */
  sourceQuoteNumber: string;
  /** VAT code on the invoice; null = the default by the customer's country and the trade direction (defaultVatCode) */
  vatCode: SellingVatCode | null;
  sortOrder: number;
  /** The Trucking consignment the row was pushed from ("trucking:consignment:<id>"); null otherwise. Read-only then. */
  sourceTruckingRef: string | null;
  /** The master job's line the row sells on at cost ("master:<masterJobId>:<lineId>"); null otherwise. Read-only then. */
  sourceMasterJobRef: string | null;
  /** The partial credit note that put this negative row on the shipment (lib/partialCredit); null otherwise */
  sourceCreditNoteId: string | null;
  /** The warehouse charge the row was accepted from ("warehouse:<gate record id>:<charge>"); null otherwise. An ordinary line: it may be changed. */
  sourceWarehouseRef: string | null;
  /** Money collected for the handling agent: billed to the consignee on an invoice of its own, no revenue of ours. */
  collect?: boolean;
  /** Made from the handling agent's booking when it was accepted. */
  fromAgent?: boolean;
  /** When the row was added: on a billed shipment, before or after its first invoice */
  createdAt: string;
}

/** A request about a cost a shipment sells on at cost: to sell it for less, or to take it off the selling. */
export interface SellingAmountRequestItem {
  id: string;
  shipmentId: string;
  jobNumber: string;
  sellingCostId: string;
  /** "amount": sell it for requestedAmount. "remove": take the row off the shipment's selling. */
  kind: "amount" | "remove";
  category: string;
  currency: string;
  /** What the shipment's share cost when asked */
  costAmount: string;
  /** What the row sold at when asked */
  currentAmount: string | null;
  requestedAmount: string;
  reason: string;
  status: "pending" | "approved" | "rejected" | "withdrawn";
  requestedById: string;
  requestedByName: string;
  requestedAt: string;
  decidedByName: string;
  decidedAt: string | null;
  comment: string;
  /** The manager who answered is the one who asked */
  selfDecision: boolean;
  /** When the one who asked opened the answer in the bell */
  answerSeenAt: string | null;
}

/** What changing the number did: written at once, or asked of a manager. */
export interface SellingAmountChangeResult {
  outcome: "saved" | "asked";
  request: SellingAmountRequestItem | null;
}

export interface AdditionalChargeItem {
  id: string;
  shipmentId: string;
  invoiceNumber: string;
  vendor: string;
  description: string;
  estAmount: string | null;
  estCurrency: string;
  realAmount: string | null;
  realCurrency: string;
  sortOrder: number;
}

export interface BillingSettingsItem {
  id: string;
  shipmentId: string;
  billingCurrency: string;
  roe: string;
  quoteRef: string;
}

export interface BillingOverrideItem {
  id: string;
  shipmentId: string;
  rowKey: string;
  billingAmount: string | null;
}

export interface GeneratedInvoiceItem {
  id: string;
  shipmentId: string;
  invoiceNumber: string;
  invoiceType: string;
  billingCurrency: string;
  totalAmount: string;
  createdAt: string;
}

/** Weekly exchange rates (Exchange page); CZK per 1 unit */
export interface ExchangeRateItem {
  id: string;
  week: string;
  validFrom: string;
  validTo: string;
  rateEur: string | null;
  rateUsd: string | null;
  note: string;
}

/** The sales quote the costs were copied from (the billing settings' quoteRef), as the Quote card of Shipment Details shows it. */
export interface CostsQuoteItem {
  quoteNumber: string;
  validUntil: string | null;
  /** The quote's owner, who sold the shipment: their e-mail (as SalesQuoteItem.ownerName). */
  ownerName: string;
}

/** Everything the Costs / Invoicing views of one shipment show */
export interface InvoicingData {
  costs: InvoiceCostItem[];
  sellingCosts: SellingCostItem[];
  additionalCharges: AdditionalChargeItem[];
  billingSettings: BillingSettingsItem | null;
  billingOverrides: BillingOverrideItem[];
  generatedInvoices: GeneratedInvoiceItem[];
  /** Null when the costs were copied from no sales quote, or it could not be read. */
  costsQuote: CostsQuoteItem | null;
  /** The master jobs its shares come from (sourceMasterJobRef), also one it is no longer on; left out when they could not be read. */
  shareMasterJobs?: ShareMasterJob[];
}

/** A master job a shipment carries a share of. */
export interface ShareMasterJob {
  id: string;
  /** "" when the master job is deleted */
  mczNumber: string;
}

/** A generated invoice lists the cost lines ("breakdown") or only the total ("total"). */
export type InvoiceType = "breakdown" | "total";

// Write inputs. Amounts are decimal strings ("1250.50"); "" clears an amount.

export interface BuyingCostInput {
  /** the charge code (apps/api/lib/chargeCodes.ts); a label is stored as its code */
  category?: string;
  /** what is charged, in words (from the quote) */
  description?: string;
  vendor?: string & MaxLen<300>;
  /** the Customer Database supplier the vendor names; "" clears it (a vendor typed by hand) */
  supplierCustomerId?: string;
  /** the day the received invoice was paid, yyyy-mm-dd; "" takes it back */
  paidOn?: string;
  estQty?: string;
  estAmount?: string;
  estCurrency?: string;
  realQty?: string;
  realAmount?: string;
  realCurrency?: string;
  /** what the quantity counts ("km", "pallet") */
  unit?: string;
  invoiceNumber?: string;
  received?: boolean;
  /** a Customer Database company id; "" clears it */
  haulierId?: string;
  sortOrder?: number;
}

/**
 * The real cost of a buying line as the page last loaded it, sent with a change of it (mock test run F1): on a billed
 * job the save is refused as changed meanwhile when the line no longer has it, so a second person typing a late real
 * cost on the same line does not overwrite the first. Amounts as decimal strings, "" for none; not written anywhere.
 */
export interface RealCostWas {
  realQtyWas?: string;
  realAmountWas?: string;
  realCurrencyWas?: string;
}

/** The rest of a buying line as the page showed it ("" for none): a save of one of these is refused when it was changed meanwhile (fault 292). */
export interface BuyingWas {
  category?: string;
  description?: string;
  vendor?: string;
  estQty?: string;
  estAmount?: string;
  estCurrency?: string;
  invoiceNumber?: string;
}

/** A shipment and its weight in a split (freight tons, or any measure the split goes by). */
export interface CostSplitLine {
  shipmentId: string;
  weight: number;
}

/** A real cost a shipment has already under a charge. */
export interface CostSplitExisting {
  realAmount: string;
  realCurrency: string;
  invoiceNumber: string;
}

/** One line of an invoice read line by line. */
export interface InvoiceLinePost {
  /** the charge code it is posted under */
  category: string & MaxLen<200>;
  /** a decimal string ("399.60"); a credit is negative */
  amount: string & MaxLen<20>;
  currency: string & MaxLen<10>;
  /** the charge as the invoice prints it */
  item?: string & MaxLen<300>;
  /** the B/L the line names, as read; on a master job a line placed by it must name its shipment's House B/L */
  bl?: string & MaxLen<100>;
  /** the shipment its B/L names, or the one a person chose */
  shipmentId?: string & MaxLen<64>;
  /** shipmentId was chosen by a person, not by the line's B/L: it need only be a shipment of the master job */
  chosen?: boolean;
  /** otherwise: the shipments it is shared out over, by weight (on a master job, by splitMethod) */
  split?: CostSplitLine[] & MaxLen<500>;
}

/** How an invoice line going to the split is shared out over a master job's shipments. */
export type InvoiceLinesSplitMethod = "wm" | "shipment";

/** An invoice's lines to post as buying rows of the shipments they belong to. */
export interface InvoiceLinesInput {
  invoiceNumber: string & MaxLen<100>;
  vendor?: string & MaxLen<200>;
  /**
   * the master job the invoice is for: every shipment a line goes to must be one of its shipments. Left out for one shipment's invoice, whose lines all name their shipment
   */
  masterJobId?: string & MaxLen<64>;
  /** on a master job: a line going to the split is shared by each shipment's W/M as the master job has it, or equally */
  splitMethod?: InvoiceLinesSplitMethod;
  lines: InvoiceLinePost[] & MaxLen<500>;
  /** it credits money: its amounts are minus, and its rows say so */
  creditNote?: boolean;
  /** post it although the invoice is booked already: on the shipment under the charge, or anywhere else (bookedElsewhere) */
  allowRepeat?: boolean;
  /** only answer what it comes to, write nothing */
  dryRun?: boolean;
  /** the supplier picked from the Customer Database: every row links it (Accounts Payable D13) */
  supplierCustomerId?: string & MaxLen<64>;
  /** refuse the post without a supplier picked (Document Reading's new invoices) */
  requireSupplier?: boolean;
  /** as read from the document as a whole (yyyy-mm-dd; decimal strings), kept on its Accounts Payable record */
  issueDate?: string & MaxLen<20>;
  dueDate?: string & MaxLen<20>;
  totalNet?: string & MaxLen<20>;
  vatAmount?: string & MaxLen<20>;
  totalGross?: string & MaxLen<20>;
  currency?: string & MaxLen<10>;
}

/** A buying row an invoice comes to. */
export interface InvoiceLinesRow {
  shipmentId: string;
  category: string;
  amount: string;
  currency: string;
  /** the shipment already has a row of this invoice number and charge: posting would count it twice */
  repeated: boolean;
  /** the real cost goes onto the shipment's estimate of the charge (one with no real cost or invoice yet), not a new row */
  ontoEstimate: boolean;
  /** the same supplier's invoice of this number is booked already on other jobs, on a Master Job or under another charge: posting it needs allowRepeat */
  bookedElsewhere: boolean;
}

/** A buying cost posted by its charge code (one line per code of a shipment). */
export interface CategoryCostInput {
  estAmount?: string;
  estCurrency?: string;
  realAmount?: string;
  realCurrency?: string;
  invoiceNumber?: string;
  vendor?: string & MaxLen<300>;
}

/** VAT code a selling line can be set to; "NP" is only ever derived, never chosen. */
export type SellingVatCode = "S21" | "Z69" | "RC" | "OUT";

/** VAT code of an invoice line: the ones a line can be set to, or NP (issuer not a VAT payer). */
export type VatCode = SellingVatCode | "NP";

/** A tax document is an invoice or a credit note that reverses one. */
export type InvoiceDocKind = "invoice" | "credit_note";

/** issued; an invoice reversed by a credit note becomes credited */
/** cancelled: withdrawn on its issue day with a manager's approval, to be corrected and issued again under the next number */
export type InvoiceDocStatus = "issued" | "credited" | "cancelled";

/**
 * Views of the Invoicing queue: all (released for billing or invoiced, not cancelled) | to_bill (Shipment Status Billing,
 * not invoiced yet) | not_invoiced | invoiced (Invoicing Status) | invoiced_charges_open (a check, P16: marked Invoiced
 * while not every charge is on an invoice - lib/billingQueue countInvoicedLines - or while a credit is owed, M3:
 * countCreditsOwed)
 */
export type QueueView = "all" | "to_bill" | "not_invoiced" | "invoiced" | "unbilled_arrivals" | "invoiced_charges_open";

/** Where a shipment stands with its ticked selling rows */
export type BillingState = "to_bill" | "partly_invoiced" | "invoiced" | "none";

export interface SellingCostInput {
  category?: string;
  /** what is charged, in words (from the quote), shown as "Invoice text": the printed line text unless `customer` holds a text of its own set in Issue invoice */
  description?: string;
  customer?: string;
  qty?: string;
  amount?: string;
  currency?: string;
  invoice?: boolean;
  sourceBuyId?: string;
  sortOrder?: number;
  /** VAT code on the invoice; "" = the default by the customer's country and the trade direction (defaultVatCode) */
  vatCode?: SellingVatCode | "";
}

/** A selling line's parts as the page showed them ("" for none): a save is refused when one of them was changed meanwhile (fault 292). */
export interface SellingWas {
  category?: string;
  description?: string;
  qty?: string;
  amount?: string;
  currency?: string;
  vatCode?: string;
}

export interface AdditionalChargeInput {
  invoiceNumber?: string;
  vendor?: string;
  description?: string;
  estAmount?: string;
  estCurrency?: string;
  realAmount?: string;
  realCurrency?: string;
  sortOrder?: number;
}

export interface BillingSettingsInput {
  billingCurrency?: string;
  /** rate of exchange, decimal string */
  roe?: string;
  quoteRef?: string;
}

export interface ExchangeRateInput {
  /** ISO week, e.g. "2026-W36" */
  week: string;
  /** yyyy-mm-dd, Monday of the week */
  validFrom: string;
  /** yyyy-mm-dd, Sunday of the week */
  validTo: string;
  rateEur?: string;
  rateUsd?: string;
  note?: string;
}

export interface ExchangeRatePatch {
  rateEur?: string;
  rateUsd?: string;
  note?: string;
}

/** Line of the Invoicing tab in Customs */
export interface CustomsInvoiceLineItem {
  id: string;
  shipmentId: string;
  category: string;
  currency: string;
  value: string | null;
  sortOrder: number;
}

/** Invoicing tab in Customs: its lines and the one Issued Invoice Number of the shipment */
export interface CustomsInvoicingItem {
  lines: CustomsInvoiceLineItem[];
  issuedInvoiceNumber: string;
  /** Job numbers of other shipments with the same Issued Invoice Number (a few of them): a warning only */
  numberAlsoOn: string[];
  /** The one currency of its total, and the rates that turn its lines into it */
  conversion: CustomsConversion;
}

/**
 * How a customs invoice comes to a total in one currency: a line in another one is converted by its ČNB rate over the
 * invoice currency's, times the ROE %, as on a customer invoice; a line in the invoice's own currency never is.
 */
export interface CustomsConversion {
  /** The currency of the total */
  currency: string;
  /** CZK per 1 unit, CZK itself included; a currency not listed has no rate */
  rates: { currency: string; czk: number }[];
  /** The ČNB fixing used (yyyy-mm-dd); null when none could be read */
  rateDate: string | null;
  roePct: number;
  /** The rate stays as it was when the invoice got its number */
  kept: boolean;
  /** Why nothing can be converted; "" when it can */
  problem: string;
  /** Another day's rate than the tax date's is used, and why; "" when it is the tax date's */
  warning: string;
}

export interface CustomsInvoiceLineInput {
  category?: string;
  currency?: string;
  value?: string;
}

/** What the page showed of the parts of a customs line it changes; "" for an empty value */
export interface CustomsInvoiceLineShown {
  category?: string;
  currency?: string;
  value?: string;
}

/** Issuer details printed on invoices (Settings → Organization → Invoicing details) */
export interface InvoiceProfileItem {
  companyName: string;
  street: string;
  city: string;
  postalCode: string;
  country: string;
  ico: string;
  dic: string;
  vatPayer: boolean;
  registerEntry: string;
  email: string;
  phone: string;
  web: string;
  logoData: string;
  bankAccounts: {
    currency: string;
    bankName: string;
    accountNumber: string;
    iban: string;
    swift: string;
  }[];
  defaultDueDays: number;
  footerNote: string;
  /** The version of the saved details, sent back with a save; "" when none are saved yet. */
  version: string;
  /** What must still be filled in before an invoice can be issued; empty = ready. */
  missingForIssue: string[];
  /** Saved bank accounts that are not valid or are doubtful (one text per account): a payment may not arrive. */
  accountProblems: { currency: string; problem: string }[];
  /** What else of the saved details is worth a look (a DIČ of another company than the IČO …); saved all the same. */
  warnings?: string[];
}

/** One save of the issuer details: who changed what, with the values before. */
export interface InvoiceProfileChangeItem {
  id: string;
  /** ISO timestamp */
  at: string;
  /** The user's e-mail; "" when it could not be read then */
  by: string;
  changes: { field: string; from: string; to: string }[];
}

/** One line of an issued invoice / credit note, or of a preview */
export interface InvoiceDocLineItem {
  /** The stored line's id (absent on a preview) */
  id?: string;
  /** On a credit note: the invoice line it corrects */
  correctsLineId?: string | null;
  description: string;
  qty: string;
  unitPrice: string;
  unitCurrency: string;
  /** Line total in the invoice currency */
  net: string;
  vatCode: VatCode;
  vatRate: string;
  sourceSellingCostId: string | null;
}

export interface InvoiceVatSummaryItem {
  vatCode: VatCode;
  vatRate: number;
  base: number;
  vat: number;
  baseCzk: number;
  vatCzk: number;
}

/** Party details printed on the invoice (snapshot taken when it was issued) */
export interface InvoicePartyItem {
  companyName: string;
  address: string;
  city: string;
  postalCode: string;
  country: string;
  ico: string;
  dic: string;
}

/** An issued invoice or credit note (immutable) */
export interface InvoiceDocItem {
  id: string;
  shipmentId: string;
  kind: InvoiceDocKind;
  status: InvoiceDocStatus;
  number: string;
  correctsInvoiceId: string | null;
  creditReason: string;
  customerId: string;
  issueDate: string;
  duzp: string;
  dueDate: string;
  currency: string;
  /** Statutory ČNB rate on the DUZP, CZK per 1 unit of the invoice currency */
  fxRate: string;
  /** Older invoices: the weekly-sheet week; "" for ČNB-rated ones */
  fxWeek: string;
  /** The ČNB fixing the rate came from (null on older invoices) */
  fxFixingDate: string | null;
  /** Company ROE % applied to lines in another currency (null on older invoices) */
  roePct: string | null;
  net: string;
  vat: string;
  gross: string;
  netCzk: string;
  vatCzk: string;
  grossCzk: string;
  vatSummary: InvoiceVatSummaryItem[];
  supplier: InvoicePartyItem;
  customer: InvoicePartyItem;
  jobNumber: string;
  note: string;
  hasPdf: boolean;
  createdAt: string;
  lines: InvoiceDocLineItem[];
}

/** What issuing would produce right now - no number yet, nothing stored */
export interface InvoicePreviewItem {
  customerId: string | null;
  /** The customer as the invoice addresses it: at its Billing address when it has one, else at its seat. */
  customer: InvoicePartyItem | null;
  /** The address above is the customer's Billing address, not its seat. */
  billingAddress: boolean;
  /**
   * The currencies the customer is billed in, as the Customer Database has them: its default, and up
   * to two others (never the default) that billing in asks to confirm. null without a customer, or when
   * it could not be read.
   */
  customerCurrencies: { currency: string; secondaryCurrencies: string[] } | null;
  /** Who issues the invoice (Settings → Organization); null until it is filled in. */
  issuer: InvoicePartyItem | null;
  /** The issuer's account in the invoice currency, printed for the payment; null when there is none. */
  bankAccount: { currency: string; bankName: string; accountNumber: string; iban: string; swift: string } | null;
  /** The sales quote the invoice names; "" when the job has none. */
  quoteNumber: string;
  /** From where to where, as the invoice prints it: port of loading (else origin) → port of discharge (else destination). */
  routeFrom: string;
  routeTo: string;
  issueDate: string;
  duzp: string;
  dueDate: string;
  currency: string;
  fxRate: number;
  /** The ČNB fixing valid on the DUZP (null when there is none yet) */
  fxFixingDate: string | null;
  /** Company ROE % on the DUZP, applied to lines in another currency */
  roePct: number;
  net: number;
  vat: number;
  gross: number;
  netCzk: number;
  vatCzk: number;
  grossCzk: number;
  vatSummary: InvoiceVatSummaryItem[];
  lines: InvoiceDocLineItem[];
  /** false while the ČNB rate of the tax date (or of a currency on a line) is missing: the amounts above are not to be shown. */
  amountsKnown: boolean;
  /** The ticked rows left out because they come to 0.00 in the invoice currency */
  zeroLineIds: string[];
  /** The VAT code of a line with none chosen, for this customer and job */
  defaultVatCode: VatCode;
  /** A stamp of everything the invoice says: sent back when issuing, which refuses an invoice that differs from it. */
  stamp: string;
  /** Everything that blocks issuing; empty = ready to issue */
  problems: string[];
  /** Some of the problems come from something that could not be read just now: trying again may cure them */
  retryable: boolean;
  /** What the user should know before issuing, without blocking it (e.g. no bank account in the currency) */
  warnings: string[];
}

/** One shipment in the Invoicing queue */
export interface BillingQueueItem {
  shipmentId: string;
  jobNumber: string;
  customer: string;
  shipper: string;
  consignee: string;
  /** The customer's record in the Customer Database; null when the name was only typed */
  customerId: string | null;
  /** Owning department ("Operation Department", …): colours the Internal Reference as on Shipments */
  department: string;
  /** House / Master BoL type: an OBL not in hand shows the whole row in red, as on Shipments */
  houseBolType: string;
  masterBolType: string;
  /** The days the original B/Ls and the telex release came (YYYY-MM-DD; null until then): an OBL is in hand from either. */
  originalsReceivedDate: string | null;
  telexReleaseReceivedDate: string | null;
  /** The carrier's original B/L or telex release is in hand, by the master job the shipment is on; null on none, where the two days above say it. */
  carrierBlInHand: boolean | null;
  tradeDirection: string;
  estimatedDeparture: string | null;
  estimatedArrival: string | null;
  /** The day it was delivered: what a Domestic or Road Department job is billed by. */
  actualDeliveryDate: string | null;
  /**
   * DUZP as the job detail shows it: that of the newest open invoice, else the default the next
   * invoice would get (ATA / ETA for imports, ATD / ETD for exports, delivery for road jobs, else today).
   */
  duzp: string;
  /** Shipment Status, e.g. "Billing [IMP]" (set by operations) */
  shipmentStatus: string;
  /** Invoiced | Not Invoiced */
  invoicingStatus: string;
  /** From the selling lines; none = no selling lines ticked */
  billingState: BillingState;
  /** Ticked charges not on an open invoice (a line below nothing is a credit, not counted) */
  rowsToBill: number;
  invoiceNumbers: string[];
  invoiced: { currency: string; gross: number }[];
  /** Selling lines of the job (with a value), and how many of them are on an open invoice */
  sellingLines: number;
  invoicedLines: number;
  /**
   * Lines below nothing on no open invoice of a job that has one: a credit owed to the customer (not counted in
   * sellingLines - it is no charge to bill). The check "Invoiced, charges or credits open" lists such a job too (M3).
   */
  creditsOwed: number;
  /**
   * Charges on no open invoice that are not ticked for Invoice: they keep the job in To bill, but issuing skips them
   * and rowsToBill leaves them out. The row says "1 line not ticked for Invoice" (mock council S5-3).
   */
  notTickedLines: number;
}

/** Number of shipments in each queue view */
export interface BillingQueueCounts {
  all: number;
  toBill: number;
  notInvoiced: number;
  invoiced: number;
  /** Their tax date has passed, not released for billing yet, not invoiced. */
  unbilledArrivals: number;
  /** Marked Invoiced, not every charge on an invoice or a credit owed: counted only when that view is asked for (it reads every invoiced job). */
  invoicedChargesOpen?: number;
}

/** One job in the job-profit report (CZK at the month's fixed ČNB average) */
export interface JobProfitRow {
  shipmentId: string;
  jobNumber: string;
  customer: string;
  freightMode: string;
  status: string;
  direction: "import" | "export";
  basis: "ata" | "atd" | "eta" | "etd" | "delivery" | "planned delivery";
  date: string;
  month: string;
  provisional: boolean; // dated by ETA / ETD, not yet by the tax date
  cancelled: boolean; // only what was really invoiced and the real costs count, and it is in no number of jobs
  revenueCzk: number;
  costCzk: number;
  profitCzk: number;
  unconverted: string[]; // currencies left out (no average for that month)
}

/** A month of the job-profit report */
export interface MonthSummary {
  month: string;
  /** The month's jobs, the cancelled ones not counted */
  jobs: number;
  revenueCzk: number;
  costCzk: number;
  profitCzk: number;
  /** What no shipment carries of the month's master jobs (masterCosts): not in the cost and the profit above */
  masterCostCzk: number;
  /** The month's average is final (month ended); else provisional */
  final: boolean;
  /** EUR and USD averages, for reference */
  averages: { currency: string; average: number }[];
}

/** What no shipment carries of a master job's costs, in CZK at the average of the month the master job falls in */
export interface JobProfitMasterCost {
  masterJobId: string;
  mczNumber: string;
  basis: "ata" | "atd" | "eta" | "etd";
  date: string;
  month: string;
  provisional: boolean; // dated by ETA / ETD
  /** Below 0: its shipments carry more than its costs come to */
  costCzk: number;
  /** Why no shipment carries it, each reason once */
  why: MasterJobLeftOver["why"][];
  unconverted: string[]; // currencies left out (no average for that month)
}

/** Job revenue, cost and profit in CZK per month (Shipment Reports) */
export interface JobProfitReport {
  from: string;
  to: string;
  /** Whose jobs these are: every job (a manager), or only those the caller is the Sales Person of */
  scope: "all" | "own";
  rows: JobProfitRow[];
  months: MonthSummary[];
  /** Jobs with neither ATA/ATD nor ETA/ETD — not in any period */
  undated: number;
  /** The master jobs' costs that no shipment carries, so that no job above has them; none in a report of one's own jobs */
  masterCosts: JobProfitMasterCost[];
  /** The master jobs with such a cost and no date: in no period */
  masterCostsUndated: number;
}

/** Which side of the Costs Breakdown gets a quote's lines. */
export type QuoteImportTarget = "buy" | "sell" | "both";

/** A side of Costs Breakdown. */
export type CostSide = "buying" | "selling";

/** How many rows a copy from a quote added to each side. */
/** What a copy of a quote's costs replaces: the lines an earlier copy left on the shipment (owner's decision of 23 Dec 2026). */
export interface QuoteImportReplaces {
  /** The quotes those lines were copied from. */
  quoteNumbers: string[];
  /** Buying lines whose estimate goes; `buyingKept` of them stay with the real cost or supplier invoice typed on them. */
  buying: number;
  buyingKept: number;
  /** Selling lines that go; `sellingInvoiced` more are on an invoice and stay. */
  selling: number;
  sellingInvoiced: number;
}

export interface QuoteImportResult {
  buying: number;
  selling: number;
  /** The sides left as they were because they hold rows of the quote already (not copied again). */
  alreadyCopied?: CostSide[];
}

/** A cost line pushed by Trucking (a price line of a consignment or a trip). */
export interface TruckingCostLine {
  /** Charge code, "road_freight" (surcharges too, told apart by the description) */
  chargeCode: string;
  description: string;
  qty: number;
  unit: string;
  unitPrice: number;
  /** qty × unitPrice as Trucking priced it */
  amount: number;
  currency: string;
  /** Buying lines: the haulier's name and Customer Database id */
  vendor: string;
  haulierId: string | null;
  /**
   * Buying lines whose real cost is known when pushed (Trucking's internal line): the real amount
   * per unit and the document number (the internal statement); left out = the real side stays open.
   */
  realAmount?: number;
  invoiceNumber?: string;
}

/** What a Trucking push did to Costs Breakdown. */
/** A difference line of a kept selling set: "Price change after invoice" (decision 9). */
export interface TruckingSellingDifference {
  /** "trucking:consignment:<id>:diff:<n>" */
  sourceRef: string;
  currency: string;
  /** Signed: negative when the price went down (a credit is owed) */
  amount: number;
}

/** A line copied from a quote that a Trucking set's own lines replaced (Review 3, M1). */
export interface TruckingReplacedQuoteLine {
  /** The Costs Breakdown row taken away: the same row is named again when the push is sent twice */
  id: string;
  side: "selling" | "buying";
  quoteNumber: string;
  /** Its words, else its charge code */
  description: string;
  /** What it came to (quantity × price; a buying line's estimate) */
  amount: number;
  currency: string;
}

export interface TruckingLinesResult {
  buying: number;
  selling: number;
  /** Selling rows of the sourceRef left as they were because one of them is on an issued invoice */
  sellingKept: number;
  /** When kept: every live difference line of the set (those this push added included); [] otherwise */
  differences: TruckingSellingDifference[];
  /**
   * Every quote line this set's pushes took away, this push's and earlier ones' (Review 3, M1): Trucking writes
   * each into the job's history, once. Left out when there is none.
   */
  replacedQuoteLines?: TruckingReplacedQuoteLine[];
}

/** The real cost of one Trucking buying row, from an approved haulier invoice (rows in their order). */
export interface TruckingRealLine {
  /** The row's description, when Trucking names it (matched first; else by position) */
  description?: string;
  amount: number;
  currency: string;
  /** The haulier's invoice number */
  invoiceNumber: string;
}

/** What a real-cost push did: the number of rows whose real side was set (or cleared). */
export interface TruckingRealResult {
  updated: number;
}

/** A job and the ČNB rates it is valued at (CZK per 1 unit). */
export interface JobCostInput {
  shipmentId: string;
  rates: { currency: string; rate: number }[];
}

/** A customer's job to value in `currency` (the customer's), with the dates that choose its rates while they are not fixed. */
export interface CustomerJobInput extends OperationsMoneyJobDates {
  currency: string;
}

/** A job's revenue, cost and profit as Costs Breakdown works them out (lib/jobCostTotals). */
export interface ShipmentCostTotals {
  shipmentId: string;
  /** In CZK; null when an amount (or the billing currency) has no rate. */
  revenueCzk: number | null;
  costCzk: number | null;
  profitCzk: number | null;
  /** In the asked currency at the job's rate; null also when that currency has no rate. */
  revenue: number | null;
  cost: number | null;
  profit: number | null;
  /** Currencies without a rate that made the totals unknown. */
  missingCurrencies: string[];
}

/** A job of the Shipments list with what its Quote card shows of its Costs Breakdown, in the job's own billing currency. */
export interface ShipmentListTotals {
  shipmentId: string;
  /** The billing currency the figures are in */
  currency: string;
  /** All three null when the job has no costs entered, or when a line has no rate (missingCurrencies) */
  selling: number | null;
  buying: number | null;
  profit: number | null;
  /** Currencies without a ČNB rate that leave the figures unknown; empty when none is missing */
  missingCurrencies: string[];
}

/** The money columns of the Shipments list. */
export interface ShipmentListMoney {
  /** Whose jobs the caller sees them of: every job, those they are the Sales Person of, or none (Job Profit's rule) */
  scope: "all" | "own" | "none";
  /** The jobs asked for that the caller may see the money of; the others are left out */
  items: ShipmentListTotals[];
}

// ─── Master job costs ──────────────────────────────────────────────

export type MasterJobSplitMethod = "wm" | "shipment";

/** A buying cost of a whole master job, shared out over its shipments. */
export interface MasterJobCostItem extends InvoiceElsewhere {
  id: string;
  masterJobId: string;
  category: string;
  description: string;
  vendor: string;
  /** The supplier `vendor` names when it was picked from the Customer Database; null for one only typed */
  supplierCustomerId: string | null;
  estQty: string | null;
  estAmount: string | null;
  estCurrency: string;
  realQty: string | null;
  realAmount: string | null;
  realCurrency: string;
  invoiceNumber: string;
  received: boolean;
  /** The one container the cost is of: only its shipments share it, by what of them is in it; "" for the whole master job */
  containerNumber: string;
  /** Charged on to the customers at cost: each share gets a selling row of the same amount */
  chargeOn: boolean;
  /** "wm": by each shipment's freight tons (an air master job's by chargeable weight); "shipment": the same part for each */
  splitMethod: MasterJobSplitMethod;
  /** Whether the line is shared out: without it the cost stays on the master job and no shipment carries a part */
  inSplit: boolean;
  /** The shipments taken out of this line's split: the line is shared out over the others */
  excludedShipmentIds: string[];
  sortOrder: number;
  /** The supplier invoice the line is billed on (Finance → Accounts Payable); null without an invoice number */
  supplierInvoiceId: string | null;
  /** The day that invoice was marked paid (yyyy-mm-dd): its real cost, number and vendor then stay as paid; null while unpaid */
  invoicePaidOn: string | null;
}

/** A shipment of the master job as the split sees it. */
export interface MasterJobHouseItem {
  shipmentId: string;
  jobNumber: string;
  /** W/M: the greater of tons and cbm (cargo dimensions, else the typed totals); byChargeableWeight: the chargeable weight, in tonnes */
  freightTon: number;
  /** Cancelled Shipment: it is listed, but gets no part of the costs */
  cancelled?: boolean;
  /** Not in the master job's box (Short-shipped): it is listed, but gets no part of the costs */
  leftBehind?: boolean;
  /** Its containers by number, each with what of it weighs there */
  containers?: { containerNumber: string; freightTon: number }[];
}

/**
 * One shipment's part of a line: totals in the line's currencies; null where the line has no amount. A billed
 * shipment's is what it carries since it was billed, whatever the line costs now.
 */
export interface MasterJobShareItem {
  lineId: string;
  shipmentId: string;
  est: string | null;
  real: string | null;
  /** A billed shipment's share only: the currencies it carries it in */
  estCurrency?: string;
  realCurrency?: string;
}

/** An amount of one master job line. */
export interface MasterJobLineAmount {
  /** The line, also one deleted since */
  lineId: string;
  amount: string;
  currency: string;
  /** In `over`: the line was taken out of the split, and this is all the billed shipments still carry of it */
  outOfSplit?: boolean;
}

/** A shipment that gets no part of a line because its cost is on it already: from its quote, or kept by Trucking. */
export interface MasterJobShareElsewhere {
  lineId: string;
  shipmentId: string;
  by: "quote" | "trucking";
}

/** A shipment no longer on the master job, and not billed, that still carries a share: taking it off failed. */
export interface MasterJobLeftCarrying {
  shipmentId: string;
  /** "" when the job could not be read */
  jobNumber: string;
}

/**
 * Whether a master job's costs are on its shipments: "none" - nothing to split; "not_processed" - no shipment carries
 * them yet; "out_of_date" - changed since the split was processed; "processed" - the shipments carry the split.
 */
export type MasterJobSplitStanding = "none" | "not_processed" | "out_of_date" | "processed";

/** Real − estimated buying cost: above 0 the cost came out higher than estimated (Profit Burning). */
export interface MasterJobVsEstimateItem {
  delta: number;
  /** The line's currency, or CZK (at today's ČNB rate) when its estimate and real cost differ in it */
  currency: string;
}

/** How the shipments stand against the split as it is now. */
export interface MasterJobSplitState {
  /** How many share rows the shipments' Costs Breakdowns carry */
  written: number;
  /** Whether the shipments not billed carry exactly the split below: when not, processing it would change them. Not whether the lines come out whole (onNobody, over) */
  inSync: boolean;
  /** Selling rows of the split that differ from it but stay as they are, being on an issued invoice */
  sellingOnInvoices: number;
  /**
   * The billed shipments (an issued invoice not credited) whose rows differ from the split: processing
   * leaves them as they are, buying and selling, until the invoice is credited
   */
  billedKept: string[];
  /** The billed shipments on the master job: each keeps the shares it carries, and the others split the rest */
  billed: string[];
  /** What of a line is on no shipment, as every one that could carry it is billed: the split has nobody to give it to */
  onNobody: MasterJobLineAmount[];
  /** What the billed shipments carry of a line above what it costs now */
  over: MasterJobLineAmount[];
  /** Billed shipments no longer on the master job and the part of its lines they keep: it is off what the others share */
  stillCarried: MasterJobStillCarried[];
  /** Shipments of the lines' splits that get no part, or no estimate, as their cost comes from elsewhere: the parts then don't add up to the line */
  elsewhere: MasterJobShareElsewhere[];
  /** Shipments that left, not billed, whose share could not be taken off then: processing the split takes it off */
  leftCarrying: MasterJobLeftCarrying[];
}

/** What a billed shipment that left the master job still carries of its lines. */
export interface MasterJobStillCarried {
  shipmentId: string;
  /** "" when the job could not be read */
  jobNumber: string;
  /** Its share of each line: the real cost, or the estimate while it has none */
  shares: { lineId: string; amount: string; currency: string }[];
}

/** The master job's Costs Breakdown: its lines, its shipments and the split as it stands now. */
export interface MasterJobCostsView {
  lines: MasterJobCostItem[];
  houses: MasterJobHouseItem[];
  /** An air master job: its shipments share a cost by their chargeable weight, not by W/M */
  byChargeableWeight: boolean;
  /** What each shipment gets when the split is processed; `split` says whether they carry it yet */
  shares: MasterJobShareItem[];
  split: MasterJobSplitState;
  /** Each line against its estimate, by line id; a line without both (or without a rate) is left out */
  vsEstimate: Record<string, MasterJobVsEstimateItem>;
  /** The whole master job against its estimates; null without a comparison */
  totalVsEstimate: MasterJobVsEstimateItem | null;
}

/** How far a master job's costs are, for its row on the list. */
export interface MasterJobCostState {
  masterJobId: string;
  /** Its cost lines with an amount or an invoice number */
  costs: number;
  /** Those of them whose supplier's invoice is not in: no number, or no real cost yet */
  invoicesMissing: number;
  split: MasterJobSplitStanding;
  /** Processing the split puts nothing more right, but its shipments' parts don't come to the costs (leftOver nobody, over, deleted) */
  notShared: boolean;
  /** Its shipments, the cancelled ones not counted, and how many of them are billed (an issued invoice not credited) */
  shipments: number;
  billed: number;
}

/** What of a master job's cost line is on no shipment now. */
export interface MasterJobLeftOver {
  lineId: string;
  /** "" with an empty description for a line deleted since */
  category: string;
  description: string;
  /** Below 0: the shipments carry more than the line costs */
  amount: string;
  currency: string;
  /** No real cost yet: its estimate */
  estimate: boolean;
  /** Not in the split; the split not processed since; every shipment that could carry it is billed or none can; carried above the cost; the line deleted */
  why: "not_in_split" | "not_processed" | "nobody" | "over" | "deleted";
}

/** A shipment's part of its master job's result, in CZK at its own ČNB rates; the figures are null when a currency has no rate. */
export interface MasterJobResultHouse {
  shipmentId: string;
  jobNumber: string;
  /** Cancelled Shipment: only what is on an invoice now and its real costs count */
  cancelled: boolean;
  /** Short-shipped: it carries no share but one it was billed with */
  leftBehind: boolean;
  billed: boolean;
  sellingCzk: number | null;
  /** Its costs that are no share of this master job's */
  ownCostsCzk: number | null;
  /** What it carries of this master job's costs */
  shareCzk: number | null;
  profitCzk: number | null;
  missingCurrencies: string[];
}

/** What of a cost line no shipment carries, with its amount in CZK at today's ČNB rate (null without one). */
export interface MasterJobResultLeftOver extends MasterJobLeftOver {
  czk: number | null;
}

/** What a master job earned over all its shipments (managers only). */
export interface MasterJobResult {
  houses: MasterJobResultHouse[];
  /** What no shipment carries */
  leftOver: MasterJobResultLeftOver[];
  /** The sum of the shipments' profits less what no shipment carries; null when a figure is not known */
  profitCzk: number | null;
}

export interface MasterJobCostInput {
  category?: string;
  description?: string;
  vendor?: string;
  /** The supplier picked from the Customer Database ("" for none); a vendor sent without it is one only typed */
  supplierCustomerId?: string;
  estQty?: string;
  estAmount?: string;
  estCurrency?: string;
  realQty?: string;
  realAmount?: string;
  realCurrency?: string;
  invoiceNumber?: string;
  received?: boolean;
  splitMethod?: MasterJobSplitMethod;
  inSplit?: boolean;
  /** The one container the cost is of ("" for the whole master job) */
  containerNumber?: string;
  /** Left out, it goes by the category: demurrage and detention are charged on */
  chargeOn?: boolean;
  sortOrder?: number;
}

/**
 * A supplier's invoice read for a whole master job: its real cost goes onto the master job's own cost line of the charge,
 * and reaches the shipments as any other cost of it does, once the split is processed.
 */
export interface MasterJobInvoiceInput {
  /** The charge code of the line */
  category: string & MaxLen<200>;
  /** What the jobs bear: the invoice's total without VAT, a decimal string above 0 */
  total: string & MaxLen<20>;
  currency: string & MaxLen<10>;
  invoiceNumber: string & MaxLen<100>;
  vendor?: string & MaxLen<200>;
  /** How the line is shared out: by W/M (an air master job's by chargeable weight), or equally */
  splitMethod: InvoiceLinesSplitMethod;
  /** The shipments left out of the line's split */
  excludedShipmentIds?: (string & MaxLen<64>)[] & MaxLen<500>;
  /** The line it goes onto, "" for a new one; left out: the charge's line still waiting for its real cost, else a new one */
  ontoLineId?: string & MaxLen<64>;
  /** The supplier picked from the Customer Database: the invoice is linked to it on Accounts Payable */
  supplierCustomerId?: string & MaxLen<64>;
  /** Refuse the post without a supplier picked */
  requireSupplier?: boolean;
  /** As read from the document as a whole (yyyy-mm-dd; decimal strings), kept on its Accounts Payable record */
  issueDate?: string & MaxLen<20>;
  dueDate?: string & MaxLen<20>;
  totalNet?: string & MaxLen<20>;
  vatAmount?: string & MaxLen<20>;
  totalGross?: string & MaxLen<20>;
  /** Post it although this supplier's invoice of the number is booked already */
  allowRepeat?: boolean;
  /** Only answer what it comes to, write nothing */
  dryRun?: boolean;
}

/** A line of the master job the invoice may go onto: of its charge, with no invoice on it yet. */
export interface MasterJobInvoiceLine {
  id: string;
  description: string;
  vendor: string;
  /** What the line comes to, estimated and real; null for none */
  est: string | null;
  estCurrency: string;
  real: string | null;
  realCurrency: string;
  splitMethod: InvoiceLinesSplitMethod;
  /** False: its cost stays on the master job, no shipment carries a part */
  inSplit: boolean;
  excludedShipmentIds: string[];
  /** The one container it is the cost of: only the shipments in it get a part; "" for the whole master job */
  containerNumber: string;
}

/** What a shipment gets of the invoice once the split is processed. */
export interface MasterJobInvoicePart {
  shipmentId: string;
  /** Its part, a billed one's as it carries it or has it by its quote's estimate; null for none */
  amount: string | null;
  /** On an issued invoice not credited: it keeps the costs it was billed with */
  billed: boolean;
  /** Trucking keeps the shipment's cost of the charge, so it gets no part */
  byTrucking: boolean;
  /** Not in the master job's box (Short-shipped), so it gets no part; left out when it was */
  leftBehind?: boolean;
  /** Real costs of the same charge the shipment has of its own: they stay, and count beside its part */
  own: CostSplitExisting[];
}

export interface MasterJobInvoiceResult {
  /** The lines it may go onto */
  lines: MasterJobInvoiceLine[];
  /** The one it goes (went) onto; null for a new line, or while `choose` */
  ontoLineId: string | null;
  /** A real cost of the charge was typed without an invoice number and may be this invoice's: ontoLineId has to be given */
  choose: boolean;
  /** This invoice is on the master job already under the charge */
  repeated: boolean;
  /** This supplier's invoice of the number is booked already elsewhere: on a job, another master job or another charge */
  bookedElsewhere: boolean;
  parts: MasterJobInvoicePart[];
  /** Its record on Accounts Payable; null for a dry run */
  supplierInvoiceId: string | null;
}

/** One side of a cost that may be counted twice: an amount of the shipment's Costs Breakdown. */
export interface CountedTwiceAmount {
  amount: string;
  currency: string;
  /** Still the estimate: no real cost has come on it */
  estimate: boolean;
  vendor: string;
  invoiceNumber: string;
}

/** A shipment that may carry one cost twice: its part of the master job's cost, and a real cost of its own for the same charge. */
export interface CountedTwiceItem {
  masterJobId: string;
  /** "" for a master job deleted since */
  mczNumber: string;
  shipmentId: string;
  jobNumber: string;
  category: string;
  shares: CountedTwiceAmount[];
  own: CountedTwiceAmount[];
  /** The shipment is billed: its buying costs are locked until its invoice is credited */
  billed: boolean;
}

export interface MasterJobCostAdd extends MasterJobCostInput {
  /** The shipments to leave out of the line's split (a copy keeps those of its line) */
  excludedShipmentIds?: string[];
  /** Adds the line right below this one, the lines under it moving down; `sortOrder` is then not used */
  afterCostId?: string;
  /**
   * With `afterCostId`: the new line is a copy of that one as it is stored now - what it costs, how it is split and who
   * is left out, not its invoice number or Received. The fields sent are then not used.
   */
  copy?: boolean;
  /** The page's own id of the line (a UUID): sent again after a lost answer, it adds no second one */
  lineId?: string;
}

/** An estimated line added with others at once (a tariff's offer). Amounts are per unit, as on any line. */
export interface MasterJobEstimate {
  /** The page's own id of the line (a UUID): sent again after a lost answer, it adds no second one */
  lineId: string & MaxLen<100>;
  category: string & MaxLen<200>;
  description: string & MaxLen<4000>; // bytes
  vendor: string & MaxLen<1000>;
  supplierCustomerId: string & MaxLen<100>;
  estQty: string & MaxLen<100>;
  estAmount: string & MaxLen<100>;
  estCurrency: string & MaxLen<20>;
  splitMethod: "wm" | "shipment";
}

/** What the screen showed of a line ("" for none): only what a save names is compared. */
export interface MasterJobCostWas {
  category?: string;
  description?: string;
  vendor?: string;
  supplierCustomerId?: string;
  estQty?: string;
  estAmount?: string;
  estCurrency?: string;
  realQty?: string;
  realAmount?: string;
  realCurrency?: string;
  invoiceNumber?: string;
  splitMethod?: MasterJobSplitMethod;
  inSplit?: boolean;
  containerNumber?: string;
  chargeOn?: boolean;
  excludedShipmentIds?: string[];
}

export interface MasterJobCostUpdate extends MasterJobCostInput {
  /** The shipments to leave out of this line's split, all of them: at least one shipment stays in */
  excludedShipmentIds?: string[];
  /**
   * What the screen showed of the line before this change: somebody else having changed one of these since, the save is
   * refused (code aborted) and nothing is written. Left out: not checked. Not stored.
   */
  was?: MasterJobCostWas;
}

/**
 * A buying cost line owed to a supplier and not yet paid (Council Outlay 7, step 6b "What we owe"): of a
 * shipment's Costs Breakdown, linked to the supplier's company and entered here, or of a master job's, on an invoice
 * of the supplier (the shares its split puts on the shipments are left out, so it counts once; Trucking's money is in
 * its haulier invoices). Amounts are as typed in Costs Breakdown.
 */
export interface SupplierCostLine {
  id: string;
  /** "" on a master job's line */
  shipmentId: string;
  /** the master job it is a line of; null on a shipment's */
  masterJobId: string | null;
  /** the shipment's job number, or the master job's own ("MCZ00000006") */
  jobNumber: string;
  category: string;
  description: string;
  invoiceNumber: string;
  /**
   * owed: received, and since when is known. expected: not received yet. untracked: ticked Received before
   * that day was kept (before payments were noted here), so it may have been paid already: listed, not counted (K2).
   */
  kind: "owed" | "expected" | "untracked";
  /** when Received was ticked, a master job's invoice booked (ISO); null when not received, or received before it was kept */
  receivedAt: string | null;
  /** its due day (its supplier invoice's own, else the received day + the supplier's payment days), yyyy-mm-dd; "" when not known, or on a credit note */
  dueOn: string;
  /** On a credit note, which is never due; left out otherwise */
  creditNote?: boolean;
  /** days past the due day; 0 when not overdue or not known */
  overdueDays: number;
  /** owed: the real cost (null when not entered). Expected: the real cost once entered, else the estimate */
  amount: number | null;
  currency: string;
}

/** What we owe a supplier in one currency, over every open line (not only those listed). */
export interface SupplierCostTotal {
  currency: string;
  owed: number;
  overdue: number;
  expected: number;
  untracked: number;
}

/** Cost lines whose vendor only names the supplier as typed text: not counted, only named (E10). */
export interface SupplierTypedName {
  vendor: string;
  lines: number;
}

/** How a supplier is used on the shipments (Council Review 5, m21): its open jobs, and when it was last put on one. */
export interface SupplierUsageResponse {
  /** jobs with a cost line linked to it that are neither billed nor cancelled */
  openJobs: number;
  /** more jobs than are read: openJobs counts only the newest */
  capped: boolean;
  /** when a cost line linked to it was last entered (ISO); null when never */
  lastUsedAt: string | null;
}

/** An approved Trucking invoice of a haulier not yet paid, in What we owe (Council Review 5, C-1). */
export interface SupplierHaulierInvoiceLine {
  id: string;
  invoiceNumber: string;
  /** owed: approved and its payment noted here. untracked: approved before payments were noted here, so it may have been paid already: listed, not counted (K2) */
  kind: "owed" | "untracked";
  /** yyyy-mm-dd */
  issueDate: string;
  /** its due day in Trucking, yyyy-mm-dd; "" when it has none */
  dueOn: string;
  /** days past the due day; 0 when not overdue, not known or untracked */
  overdueDays: number;
  /** the invoice's total, with VAT; a credit note's below 0 */
  amount: number;
  currency: string;
  /** A credit note not settled yet (Owl Council 3, F4 · H4): it takes what it gives back off what we owe */
  creditNote: boolean;
}

/** What we owe a haulier on its Trucking invoices in one currency, with VAT, over all of them (not only those listed). */
export interface SupplierHaulierInvoiceTotal {
  currency: string;
  owed: number;
  overdue: number;
  untracked: number;
}

/**
 * Whether a haulier's Trucking invoices are in What we owe. included: they are; unavailable: Trucking could not be read;
 * none: the supplier is no haulier and has none (they stay after the Haulier role is taken off).
 */
export type SupplierHaulierInvoicesStatus = "included" | "unavailable" | "none";

export interface SupplierHaulierInvoices {
  status: SupplierHaulierInvoicesStatus;
  /** most overdue first, then by due day (none last) (at most 300) */
  owed: SupplierHaulierInvoiceLine[];
  /** the newest issued first (at most 200) */
  untracked: SupplierHaulierInvoiceLine[];
  /** with VAT, never added to the shipment costs' totals (without VAT) */
  totals: SupplierHaulierInvoiceTotal[];
  /** how many there are of each, and of the owed: with no due day */
  counts: { owed: number; untracked: number; dueUnknown: number };
  /** more unpaid invoices than Trucking hands at once (10,000): the totals leave the latest due out */
  truncated: boolean;
}

export interface SupplierCostsResponse {
  /** most overdue first, then oldest received (at most 300) */
  owed: SupplierCostLine[];
  /** of the lines entered last (at most 200), the newest job first */
  expected: SupplierCostLine[];
  /** of the lines entered last (at most 200), the newest job first */
  untracked: SupplierCostLine[];
  /** each currency over every open line, without VAT (as typed) */
  totals: SupplierCostTotal[];
  /** how many there are of each, and of the owed: without a real cost, with no known due day */
  counts: { owed: number; expected: number; untracked: number; withoutAmount: number; dueUnknown: number };
  /** the supplier's payment days the due days were worked out with; null when not set */
  paymentDays: number | null;
  typedNames: SupplierTypedName[];
  /** a haulier's approved Trucking invoices not yet paid, apart: their totals are with VAT */
  haulierInvoices: SupplierHaulierInvoices;
}

// ── Main search (the app-wide search in the top bar) ──────────────────────────

/** GET /search/invoices: the typed text and how many rows to give. */
export interface SearchInvoicesRequest {
  /** What was typed; fewer than 2 characters (trimmed) give no rows. */
  q: string & MaxLen<200>;
  /** Rows to give: 5 when left out, 1 to 50. */
  limit?: number;
}

/** An issued tax document (invoice or credit note) found by the main search. */
export interface SearchInvoiceItem {
  id: string;
  number: string;
  /** invoice | credit_note */
  kind: string;
  /** issued | credited */
  status: string;
  /** The customer as printed on the document. */
  customerName: string;
  /** The shipment's job number as printed on the document. */
  jobNumber: string;
  shipmentId: string;
  /** YYYY-MM-DD */
  issueDate: string;
  /** Total with VAT, in the document's currency. */
  gross: number;
  currency: string;
}

export interface SearchInvoicesResponse {
  /** The matching documents, newest issue date first, at most `limit`. */
  items: SearchInvoiceItem[];
  /** How many documents match in all. */
  total: number;
}

/** One line of an invoice in the credit dialog: what it was, and what is left of it to credit. */
export interface CreditableLineItem {
  lineId: string;
  description: string;
  qty: number;
  unitPrice: number;
  /** The line's own currency: what to credit is asked in it */
  unitCurrency: string;
  /** qty × unit price, in the line's own currency */
  amount: number;
  /** What is left of it to credit, in the line's own currency */
  remainingAmount: number;
  /** Invoice-currency units per 1 unit of the line's currency */
  fxRate: number;
  /** The line's total and what is left of it, in the invoice currency */
  net: number;
  remainingNet: number;
  vatCode: VatCode;
  vatRate: number;
}

/** What the credit dialog shows of an invoice. */
export interface CreditOptionsItem {
  invoiceId: string;
  number: string;
  currency: string;
  gross: string;
  /** What partial credit notes took off it so far (gross, negative), and their numbers */
  creditedGross: string;
  creditNoteNumbers: string[];
  lines: CreditableLineItem[];
  /** A partial credit note waiting for a manager, if any */
  pendingRequest: CreditNoteRequestItem | null;
  /** What is paid on the invoice now ("0.00" for nothing): cancelled, it waits in Accounts Receivable to be refunded. */
  paid: string;
  /** The latest Pohoda file the invoice went out in: cancelled, it has to be removed there too. */
  exportedToPohoda: { fileName: string; at: string } | null;
}

export interface CreditNoteRequestLineItem {
  lineId: string;
  description: string;
  unitCurrency: string;
  /** What to credit, in the line's own currency */
  amount: string;
  /** The same in the invoice currency, when asked */
  net: string;
}

/** A request to credit an invoice in part, and its answer (Sales → Managers → Billing approvals). */
export interface CreditNoteRequestItem {
  id: string;
  shipmentId: string;
  jobNumber: string;
  invoiceId: string;
  invoiceNumber: string;
  customerName: string;
  currency: string;
  lines: CreditNoteRequestLineItem[];
  net: string;
  vat: string;
  gross: string;
  invoiceGross: string;
  reason: string;
  status: "pending" | "approved" | "rejected" | "withdrawn";
  requestedById: string;
  requestedByName: string;
  requestedAt: string;
  decidedByName: string;
  decidedAt: string | null;
  comment: string;
  selfDecision: boolean;
  answerSeenAt: string | null;
  creditNoteId: string | null;
  creditNoteNumber: string;
}

/** What is wrong with an invoice, as the one asking to change it ticks it */
export type InvoiceFixItem = "lines" | "customer" | "duzp" | "currency" | "text" | "other";

/** A request to change an invoice on its issue day, and its answer (Sales → Managers → Billing approvals). */
export interface InvoiceChangeRequestItem {
  id: string;
  shipmentId: string;
  jobNumber: string;
  invoiceId: string;
  invoiceNumber: string;
  customerName: string;
  currency: string;
  gross: string;
  /** The invoice's issue date: the request can be answered only on it */
  issueDate: string;
  fixes: InvoiceFixItem[];
  reason: string;
  status: "pending" | "approved" | "rejected" | "withdrawn" | "expired";
  requestedById: string;
  requestedByName: string;
  requestedAt: string;
  decidedByName: string;
  decidedAt: string | null;
  comment: string;
  selfDecision: boolean;
  answerSeenAt: string | null;
  /** What is paid on the invoice now ("0.00" for nothing): cancelled, it waits in Accounts Receivable to be refunded. */
  paid: string;
  /** The latest Pohoda file the invoice went out in: cancelled, it has to be removed there too. */
  exportedToPohoda: { fileName: string; at: string } | null;
}

// ── Accounts Payable (Council Outlay 9, 17 Nov 2026) ──

export type PayableStatus = "booked" | "approved" | "refused";
export type PayableMarkItem =
  | "not_linked"
  | "vat_unreliable"
  | "account_not_published"
  | "bank_changed"
  | "supplier_pending"
  | "supplier_declined"
  | "low_rating"
  | "no_terms"
  | "same_number_other_supplier"
  /** The same supplier's invoice of this number is here once linked and once under a typed name */
  | "same_invoice_typed"
  | "lines_above_total"
  | "due_before_issue"
  | "issue_in_future"
  /** The total without VAT and the VAT do not come to the total with VAT */
  | "totals_differ"
  /** A credit note whose lines add to the jobs' costs: not approved nor paid until they are a minus */
  | "credit_adds_cost";

/** One line of a supplier invoice: a cost on a job, or on a master job. */
export interface PayableLineItem {
  lineId: string;
  /** "job" = a shipment's Costs Breakdown line; "master_job" = a master job's line (shared out to its jobs) */
  kind: "job" | "master_job";
  shipmentId: string | null;
  masterJobId: string | null;
  /** The job's or master job's number */
  jobNumber: string;
  customer: string;
  category: string;
  description: string;
  /** What the line was estimated at, in its estimate currency (null: no estimate) */
  estimate: number | null;
  estCurrency: string;
  /** What the invoice bills on the line */
  amount: number | null;
  currency: string;
  /** amount − estimate, when both are in one currency */
  difference: number | null;
  /** The job's Invoicing Status (Invoiced: its customer was billed) */
  jobInvoicingStatus: string;
}

export interface PayableClaimItem {
  id: string;
  shipmentId: string;
  /** open | accepted | rejected | withdrawn */
  status: string;
  reason: string;
  claimAmount: string | null;
  claimCurrency: string;
  /** The amount as it was typed before claims had a number */
  amountText: string;
  /** Tied to this invoice (false: matched by the job and the number typed) */
  linked: boolean;
}

/** A supplier invoice as Accounts Payable lists it. */
export interface PayableInvoiceItem {
  id: string;
  supplierCustomerId: string | null;
  haulierId: string | null;
  /** The supplier's name: the Customer Database's, else as written on the lines */
  supplier: string;
  vendor: string;
  invoiceNumber: string;
  kind: "invoice" | "credit_note";
  issueDate: string | null;
  /** The due day: the invoice's own, else the booked day plus the supplier's payment days */
  due: string | null;
  dueSource: "invoice" | "terms" | "none";
  daysOverdue: number;
  /** The day it was booked (yyyy-mm-dd) */
  bookedOn: string;
  /**
   * The earliest day it may be noted paid (yyyy-mm-dd): the day it was received. Null when it never was stamped
   * (gathered from older lines, a master job's): paid before Accounts Payable existed, any past day may be noted.
   */
  paidNotBefore: string | null;
  /** What its lines bill the jobs, per currency, without VAT */
  amounts: { currency: string; amount: number }[];
  /**
   * What the supplier is paid, one amount in one currency (none while it has no amount): the document's total with VAT
   * once known (withVat), else as `amounts`. Lines in several currencies with no total entered: an estimate at the ČNB
   * rate (estimated), none when no rate could be read.
   */
  payable: { currency: string; amount: number; withVat: boolean; estimated?: boolean }[];
  /** As read from the document (null: not read) */
  totalNet: string | null;
  vatAmount: string | null;
  totalGross: string | null;
  currency: string;
  status: PayableStatus;
  paidOn: string | null;
  paidBy: string;
  decidedBy: string;
  decidedAt: string | null;
  decisionReason: string;
  selfDecision: boolean;
  source: "reading" | "typed" | "master_job" | "backfill";
  enteredBy: string;
  document: { shipmentId: string; attachmentId: string; name: string } | null;
  lines: PayableLineItem[];
  /** The job numbers it bills, in order */
  jobs: string[];
  marks: PayableMarkItem[];
  claims: PayableClaimItem[];
  /** The jobs a claim on it can be raised on: its own, for a master job's line the shipments of that master job */
  claimJobs: { shipmentId: string; jobNumber: string }[];
  /** The numbers of shipments that left its master job but still carry a share of it (billed before they left): found by them */
  shareJobs?: string[];
  /** Whether any shipment carries a share of its master job's lines: false before the split was ever processed */
  sharesSplit?: boolean;
  /** Why the VAT register's checks stop its approval and its payment (Czech VAT payers only); "" when they don't */
  vatStop: string;
  /** Linked to a company that is no longer in the Customer Database */
  supplierGone: boolean;
  /** An open claim disputes it (its payment is held) */
  claimed: boolean;
  /** The signed-in user is the Person in Charge or Holiday Cover of one of its jobs */
  mine: boolean;
  /**
   * Why it can't be approved or paid yet for its amounts: a line with no real cost, named ("" when every line has
   * one; mock council M2), or lines in several currencies with no total of the document. The page greys Approve and Mark paid with it.
   */
  missingAmount: string;
  /** One of its lines bills more than estimated */
  aboveEstimate: boolean;
  /** One of its jobs is invoiced to the customer already */
  jobBilled: boolean;
  /** One of its jobs is invoiced to the customer in part, not fully */
  jobPartlyBilled: boolean;
  /** It was booked on or after the day one of its jobs was first invoiced to the customer: a cost that came after billing */
  arrivedAfterBilling: boolean;
  version: number;
}

/** A cost no invoice has come for yet (the Expected tab: what to accrue at month-end): an estimate, or a real cost typed without the invoice's number. */
export interface PayableExpectedItem {
  lineId: string;
  /** "" on a master job's line */
  shipmentId: string;
  /** The master job it is a line of (jobNumber is then its number); null on a job's */
  masterJobId: string | null;
  /** On a master job's line, the numbers of its shipments: it is found by them */
  masterShipmentJobs?: string[];
  jobNumber: string;
  customer: string;
  category: string;
  description: string;
  vendor: string;
  supplierCustomerId: string | null;
  /** The real cost is in without its invoice number: `estimate` and `currency` are then that real cost */
  realCostIn: boolean;
  estimate: number;
  currency: string;
  jobStatus: string;
  /** The job's ETD (export) or ETA (import) month is not known here: the job's created day is the closest */
  createdOn: string;
  mine: boolean;
  jobBilled: boolean;
  /** A handling agent's charge agreed once the job was invoiced (Council Outlay 19, F2). Left out otherwise. */
  afterInvoicing?: boolean;
  /** A haulier cost from Trucking: its invoice is entered in Trucking, not here (Owl Council 3, F1 · M6) */
  fromTrucking: boolean;
}

/** A haulier invoice from Trucking, as Accounts Payable shows it (read-only; acted on in Trucking). */
export interface PayableHaulierItem {
  id: string;
  haulierCustomerId: string;
  haulierName: string;
  invoiceNumber: string;
  issueDate: string | null;
  dueDate: string | null;
  currency: string;
  net: number;
  vat: number;
  gross: number;
  /** Trucking's own status (DRAFT, NEEDS_APPROVAL, BLOCKED, APPROVED, REJECTED…) */
  status: string;
  paidOn: string | null;
  claimed: number;
  refs: string[];
  daysOverdue: number;
  /** False for an approved invoice from before payments were noted in Trucking: it may have been paid, so it is not To pay */
  paymentTracked: boolean;
  /** An approved invoice not paid yet: why Trucking says it may not be paid today (VAT register, account); [] otherwise */
  payReasons: string[];
  /** A credit note gives back part of an approved invoice (Owl Council 3, F4 · H4): its amounts are below 0 */
  kind: "INVOICE" | "CREDIT_NOTE";
  /** A credit note's invoice number; "" for an invoice */
  creditsInvoiceNumber: string;
}

export interface PayableCounts {
  all: number;
  toPay: number;
  overdue: number;
  toApprove: number;
  refused: number;
  claimed: number;
  paid: number;
  expected: number;
}

export interface PayablesResponse {
  invoices: PayableInvoiceItem[];
  expected: PayableExpectedItem[];
  /** More invoices than the list holds: the oldest are left out */
  truncated: boolean;
  /** More expected lines than the list holds: the newest are listed, the count and the totals cover all */
  expectedTruncated: boolean;
  /** Whether the suppliers' facts (payment terms, VAT checks) could be read just now */
  factsRead: boolean;
  /** Whether the claims could be read just now (false: a held payment may not show) */
  claimsRead: boolean;
  haulier: { status: "included" | "unavailable"; invoices: PayableHaulierItem[]; truncated: boolean };
  counts: PayableCounts;
  /** Per currency: what is still to pay and what of it is overdue (each invoice's `payable`; `estimated`: an estimate at the ČNB rate is in it), and what is expected (without VAT) */
  totals: { toPay: { currency: string; amount: number; estimated?: boolean }[]; overdue: { currency: string; amount: number; estimated?: boolean }[]; expected: { currency: string; amount: number }[] };
  dueThisWeek: number;
  /** Trucking's approved haulier invoices due in the same days, which dueThisWeek does not count */
  dueThisWeekTrucking: number;
  /** Whether the signed-in user may approve, refuse and mark paid (a manager) */
  canDecide: boolean;
  today: string;
}

export interface PayableEventItem {
  id: string;
  action: string;
  fromStatus: string;
  toStatus: string;
  by: string;
  reason: string;
  payload: Record<string, unknown>;
  at: string;
}

export interface PayableDetailResponse {
  invoice: PayableInvoiceItem;
  events: PayableEventItem[];
  /** The lines as they were when it was refused */
  refusedLines: { kind: "job" | "master_job"; ownerId: string; category: string; description: string; amount: number | null; currency: string }[];
  canDecide: boolean;
  /** Whether the supplier's facts could be read just now */
  factsRead: boolean;
  /** Whether the claims could be read just now */
  claimsRead: boolean;
  /** The read document's file with a signed link (it lasts an hour); null when there is none, it is gone or it could not be looked up just now */
  documentFile: PayableDocumentFile | null;
  /** What it bills of money collected for the agent that the consignee has not paid yet: a manager is asked before it is marked paid. */
  notCollected: NotCollectedItem[];
  /** The document the invoice names is no longer among the shipment's documents */
  documentGone: boolean;
}

export interface NotCollectedItem extends CollectedState {
  lineId: string;
  jobNumber: string;
  description: string;
  amount: number;
  currency: string;
}

/** A supplier invoice's read document, as the shipment keeps it. */
export interface PayableDocumentFile {
  fileName: string;
  fileType: string;
  contentUrl: string;
}

/** What the bell shows of Accounts Payable. */
export interface PayableNoticeItem {
  invoiceId: string;
  supplier: string;
  invoiceNumber: string;
  jobs: string[];
  /** What the supplier is owed, as Accounts Payable has it (`payable`) */
  amounts: { currency: string; amount: number; withVat?: boolean; estimated?: boolean }[];
  aboveEstimate: boolean;
  jobBilled: boolean;
  bookedAt: string;
}

export interface PayablesForMeResponse {
  /** Invoices waiting for a manager's approval (0 for anyone else) */
  toApprove: number;
  /** Invoices booked in the last 7 days on jobs the user is Person in Charge or Holiday Cover of, not yet opened */
  booked: PayableNoticeItem[];
}

// ── Accounts Receivable (Council Outlay 10, 18 Nov 2026) ──
// One row per issued invoice, its credit notes folded in (D1); amounts with VAT in the invoice's currency, never
// converted (D6). Statuses and marks are the words of D3 (the web turns them into text).

/** written_off (step 7): nothing is left to pay, closed by confirmed write-offs or bank charges, no money paid */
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
  | "not_in_customer_list"
  /** An automatic reminder may not have reached the customer: its e-mail failed, and nothing was recorded since */
  | "reminder_not_sent"
  /** A write-off or bank charge waits for a second manager (step 7, D13) */
  | "write_off_waiting"
  /** A confirmed write-off counts on an invoice that also has money paid */
  | "part_written_off"
  /** A confirmed bank charge counts on it */
  | "bank_charge";

/** A line on an invoice's receivable: money paid, carried over, or (step 7) a write-off or bank charge. */
export type ReceivableLineKind = "payment" | "carried_over" | "write_off" | "bank_charge";
export type AgingBucket = "current" | "1-30" | "31-60" | "61-90" | "90+";

export interface ReceivableAmount {
  currency: string;
  amount: number;
}

/** An issued invoice as Accounts Receivable lists it. */
/** A credit note as the list row carries it: its number, day and amount (with VAT, negative, the invoice's currency), and who issued it. */
export interface ReceivableRowCreditNote {
  number: string;
  issueDate: string;
  gross: number;
  /** Who issued it (e-mail); "" when unknown */
  issuedBy: string;
  /** Their display name (the e-mail when they have none); "" when unknown */
  issuedByName: string;
}

export interface ReceivableItem {
  /** The invoice id */
  id: string;
  number: string;
  customerId: string;
  /** The customer's name as on the invoice */
  customer: string;
  /** Its name in the Customer Database now, when that is another one (renamed since): the search finds it by both. Left out otherwise */
  customerNow?: string;
  shipmentId: string;
  jobNumber: string;
  issueDate: string;
  duzp: string;
  dueDate: string;
  currency: string;
  net: number;
  vat: number;
  gross: number;
  grossCzk: number;
  /** What its credit notes took off (a positive number) */
  credited: number;
  /** What live payments paid (money: payments and carried over) */
  paid: number;
  /** Confirmed, live write-offs (step 7) */
  writtenOff: number;
  /** Confirmed, live bank charges (step 7) */
  bankCharges: number;
  /** gross − credited − paid − writtenOff − bankCharges; below 0 = to refund */
  leftToPay: number;
  status: ReceivableStatus;
  marks: ReceivableMark[];
  daysOverdue: number;
  agingBucket: AgingBucket | null;
  paymentTerms: string;
  promisedOn: string | null;
  disputed: boolean;
  reminderLevel: number;
  lastRemindedOn: string | null;
  lastPaidOn: string | null;
  creditNoteNumbers: string[];
  /** The credit notes on it, oldest first: the CSV gives each its own line, as accounting books them (D1) */
  creditNotes: ReceivableRowCreditNote[];
  /** E-mails; "" when unknown */
  personInCharge: string;
  holidayCover: string;
  salesOwner: string;
  /** The user is the job's Person in Charge or Holiday Cover (the Accounts Payable rule) */
  mine: boolean;
  /** The user is the customer's Sales Owner */
  myCustomer: boolean;
  /** Who issued it (e-mail); "" when unknown */
  issuedBy: string;
  /** Their display name (the e-mail when they have none); "" when unknown */
  issuedByName?: string;
  /** The receivable's version (1 before any write) */
  version: number;
  /**
   * Issued again after a credit note (mock test council Y2): the issue day of the invoice it replaces - a payment may be
   * noted from that day on. null (or absent) when it replaces none.
   */
  issuedAgainFrom?: string | null;
}

/** What one customer owes in one currency, by age. */
export interface ReceivableCustomerRow {
  customerId: string;
  customer: string;
  /** Its name in the Customer Database now, when that is another one. Left out otherwise */
  customerNow?: string;
  salesOwner: string;
  currency: string;
  unpaid: number;
  current: number;
  d1to30: number;
  d31to60: number;
  d61to90: number;
  d90plus: number;
  oldestDue: string | null;
  invoices: number;
  /** From the Customer Database (0 = none); the web converts */
  creditLimit: number;
  creditCurrency: string;
  /**
   * What the customer owes besides on entries typed by hand into its invoice list, per currency (the same on each of its
   * rows): they count to the credit limit, as on the customer's page, and are in no other figure here. Left out when none.
   */
  byHand?: ReceivableAmount[];
}

export type ReceivablePeriod = "90d" | "12m" | "all";

export interface ReceivablesResponse {
  /** Every unpaid / part-paid invoice (and one to refund) + the others issued in the period */
  rows: ReceivableItem[];
  /** More than 2000 invoices with nothing left to pay: the oldest of those are left out, and the page says so */
  truncated: boolean;
  /** More invoices with something left to pay than are read at once (20,000): the figures are too low. Left out otherwise */
  owedTruncated?: boolean;
  period: ReceivablePeriod;
  counts: {
    unpaid: number;
    overdue: number;
    paid: number;
    /** Status Written off (step 7) */
    writtenOff: number;
    creditedCancelled: number;
    all: number;
    promised: number;
    disputed: number;
    byCustomer: number;
  };
  totals: { toCollect: ReceivableAmount[]; overdue: ReceivableAmount[] };
  dueThisWeek: number;
  over60: number;
  customersOwing: number;
  /** One per customer and currency with something left to pay */
  byCustomer: ReceivableCustomerRow[];
  /** A manager: notes payments and takes them back */
  canAct: boolean;
  /** The job and customer facts could be read (else names and owners are blank) */
  factsRead: boolean;
  today: string;
  /**
   * The day the app's automatic reminders start (mock test council P18): an owed invoice due before it is never
   * reminded by the app. null while they are off, e-mail from the app is off, or no run has set the day yet.
   */
  autoRemindersSince: string | null;
}

export interface ReceivableLineItem {
  description: string;
  qty: number;
  unit: string;
  unitPrice: number;
  /** The unit price's currency; net, VAT and gross are in the invoice's */
  currency: string;
  net: number;
  vatRate: number;
  vat: number;
  gross: number;
}

export interface ReceivableCreditNoteItem {
  id: string;
  number: string;
  issueDate: string;
  /** Negative */
  gross: number;
  reason: string;
  /** The credit note of the whole invoice (or of what partial ones left of it) */
  full: boolean;
  /** Who issued it (e-mail); "" when unknown (D25) */
  issuedBy: string;
  /** Their display name (the e-mail when they have none); "" when unknown */
  issuedByName: string;
}

export interface ReceivablePaymentItem {
  id: string;
  kind: ReceivableLineKind;
  /** null: carried over, the day not known; a write-off's or bank charge's day is the day it was written */
  paidOn: string | null;
  amount: number;
  note: string;
  /** Why a write-off or bank charge closes what is left ("" for a payment) */
  reason: string;
  /** One bank payment over several invoices: the same reference on each of its lines ("" when none) */
  bankRef: string;
  by: string;
  at: string;
  /** A write-off or bank charge counts once confirmed: by whom, when, and whether by the manager who wrote it (no other manager) */
  confirmed: { by: string; at: string; self: boolean } | null;
  /** A write-off or bank charge waiting for a second manager (not confirmed, not taken back) */
  waiting: boolean;
  /** The signed-in user may confirm this waiting line */
  canConfirm: boolean;
  /** A waiting line nobody can confirm as the invoice is now (paid, credited, cancelled …), and what to do. Left out otherwise */
  confirmProblem?: string;
  /**
   * Taken back: by whom, when, why, and how (mock test council P8) - noted by mistake (it never counted), or reversed on
   * `reversedOn` (a bank return, a refund: it counted as paid until that day)
   */
  takenBack: { by: string; at: string; reason: string; kind: "mistake" | "reversed"; reversedOn: string | null } | null;
}

export interface ReceivableNoteItem {
  id: string;
  kind: "note" | "promise" | "dispute" | "dispute_closed" | "reminder";
  text: string;
  promisedOn: string | null;
  reminderLevel: number | null;
  recipient: string;
  by: string;
  at: string;
}

export interface ReceivableEventItem {
  id: string;
  action: string;
  fromStatus: string;
  toStatus: string;
  by: string;
  at: string;
  reason: string;
  payload: Record<string, unknown>;
}

export interface ReceivableCustomerFacts {
  paymentTerms: string;
  creditLimit: number;
  creditCurrency: string;
  salesOwner: string;
  /** What the customer owes on its invoices, per currency */
  unpaid: ReceivableAmount[];
  overdueCount: number;
  /** Who a reminder goes to (by contact role); null when no contact has an e-mail */
  reminderTo: { name: string; email: string; role: string } | null;
}

export interface ReceivableDetailResponse {
  row: ReceivableItem;
  lines: ReceivableLineItem[];
  creditNotes: ReceivableCreditNoteItem[];
  payments: ReceivablePaymentItem[];
  notes: ReceivableNoteItem[];
  events: ReceivableEventItem[];
  /** null when the Customer Database could not be read */
  customerFacts: ReceivableCustomerFacts | null;
  canAct: boolean;
  today: string;
  /** A hand-over to the customer's list failed, or the shipment's statuses could not be moved: a manager may send it again */
  sendAgain: boolean;
  /** Among what failed: the shipment's statuses after the invoice or a credit note. Left out otherwise */
  statusesFailed?: boolean;
  /** In the answer to "Send again" only: something did not get through yet, and is tried again by itself */
  stillWaiting?: boolean;
  /**
   * A payment that may be for this invoice waits on a bank statement for a manager to confirm it (mock test council X5);
   * null when none, or when the statements could not be read just now
   */
  paymentWaiting: ReceivablePaymentWaiting | null;
  /**
   * The reminder as the app's own e-mail writes it (lib/reminderTexts: the customer's language, the bank account and
   * the variable symbol), for each level the user may record, for the user's own mail program (mock test council m3);
   * empty when the invoice is not owed
   */
  reminderDrafts: ReceivableReminderDraft[];
}

/** A payment read from a bank statement, not confirmed yet, that may be for the invoice. */
export interface ReceivablePaymentWaiting {
  statementId: string;
  fileName: string;
  bookingDate: string | null;
  amount: number;
  currency: string;
  /** "A payment that may be for this invoice is waiting on bank statement …" */
  text: string;
}

/** A reminder's subject and text as the user's mail program opens them. */
export interface ReceivableReminderDraft {
  level: 1 | 2 | 3;
  /** cs | en: the customer's language */
  language: string;
  subject: string;
  body: string;
}

export type ReceivableMilestone = "overdue_1" | "overdue_14" | "overdue_30" | "paid";

/** What the bell shows of Accounts Receivable (D18). */
export interface ReceivableNoticeItem {
  /** `${invoiceId}:${milestone}` */
  key: string;
  invoiceId: string;
  milestone: ReceivableMilestone;
  number: string;
  customer: string;
  jobNumber: string;
  leftToPay: number;
  currency: string;
  daysOverdue: number;
  why: "sales_owner" | "person_in_charge";
  /** An overdue notice: a payment that may be for it waits on a bank statement (mock test council X5) */
  paymentWaiting: boolean;
}

export interface ReceivablesForMeResponse {
  notices: ReceivableNoticeItem[];
}

/** Whether releasing a job's cargo or documents should warn about payment (D20): never a stop. */
export interface ReleaseCheckResponse {
  warn: boolean;
  customer: string;
  prepayment: boolean;
  customerOverdueCount: number;
  unpaid: { invoiceId: string; number: string; leftToPay: number; currency: string; daysOverdue: number }[];
  /**
   * The job's customer is on prepayment and the job has selling with a value not yet invoiced (mock test council L3,
   * n6): the amounts per currency, net as priced; empty when not, or when the customer's terms could not be read. Then
   * warn and prepayment are true too: the release is stopped as for an unpaid prepayment invoice. Absent from older
   * servers.
   */
  prepaymentUninvoiced?: ReceivableAmount[];
  /**
   * The job's customer is on prepayment and nothing is priced on the job: no selling with a value and no invoice. Then
   * warn and prepayment are true too: the House BoL release and the warehouse's are stopped until it is priced, invoiced
   * and paid, or a manager releases it with a reason. Absent when not, or when the customer's terms could not be read.
   */
  prepaymentNothingPriced?: boolean;
}

export interface ReceivableRowsResponse {
  rows: ReceivableItem[];
}

export interface ReceivableCustomerRowsResponse {
  rows: ReceivableItem[];
  truncated: boolean;
  /** More invoices still owed than are read at once (20,000): some of the owed are missing. Left out otherwise */
  owedTruncated?: boolean;
  canAct: boolean;
  today: string;
}

// ── Accounts Receivable, step 7 (18 Nov 2026) ──

/** The release check as the shipments service asks it: the warning, and whether the prepayment stop applies (D20's later yes). */
export interface ReleaseCheckInternalResponse extends ReleaseCheckResponse {
  /** The job has an invoice on prepayment with something left to pay (unpaid or part paid): the release is refused for a user */
  prepaymentUnpaid: boolean;
  /** The owed invoices on prepayment: those the stop names and a manager's override records */
  prepaymentInvoices: { invoiceId: string; number: string; leftToPay: number; currency: string }[];
  /**
   * The job's customer is on prepayment and the job has selling with a value not yet invoiced (mock test council L3):
   * the amounts per currency, net as priced; empty when not. Then prepaymentUnpaid is true too: a release waits until
   * it is invoiced and paid, or a manager releases it with a reason. Always sent; optional for older callers.
   */
  prepaymentUninvoiced?: ReceivableAmount[];
  /**
   * True when the job has selling not yet invoiced but its customer's terms could not be read (Shipments or Customers
   * did not answer): the stop before any invoice (L3) was left out of this answer, and prepaymentUnpaid is as the
   * invoices say. Absent when it was checked.
   */
  prepaymentUninvoicedUnchecked?: boolean;
  /**
   * True when nothing is priced on the job: no selling line with a value and no invoice (Owl Council 2, F8). A fact
   * only - the stops above are as they were; Warehouse's gate holds the release of such a job of a
   * prepayment customer. Absent when something is priced.
   */
  nothingPriced?: boolean;
}

/** What a customer owes per Invoicing's own figures (the credit warning, mock test council m5). */
export interface ReceivableCustomerOwedResponse {
  /** Left to pay on the invoices still owed, per currency, never converted */
  unpaid: ReceivableAmount[];
  /** How many of them are overdue */
  overdueCount: number;
  /** The oldest due day among the overdue ones */
  oldestOverdueDue: string | null;
}

/** One line of the month-end list: an invoice as it stood at the end of the day asked. */
export interface ReceivableAsAtRow {
  invoiceId: string;
  number: string;
  customerId: string;
  /** The name on the invoice */
  customer: string;
  shipmentId: string;
  /** The job number printed on the invoice */
  jobNumber: string;
  issueDate: string;
  dueDate: string;
  currency: string;
  gross: number;
  /** Credit notes issued on or before the day */
  credited: number;
  /** Payments paid on or before the day, and those carried over */
  paid: number;
  /** Write-offs and bank charges confirmed on or before the day */
  writtenOff: number;
  /** What was left to pay at the end of the day, in the invoice's currency (above 0: it is listed) */
  leftToPay: number;
  /** The invoice's own rate: CZK per 1 unit (ČNB on its tax date) */
  fxRate: number;
  /** leftToPay × fxRate, rounded to 2 decimals */
  leftToPayCzk: number;
  /** Days overdue on the day (0 when not) */
  daysOverdue: number;
  agingBucket: AgingBucket | null;
  /** A payment carried over from the customer's list counts: paid before Accounts Receivable, day not known */
  carriedOver: boolean;
}

/** An invoice the customer had paid too much on at the end of the day: money to give back, never taken off the totals. */
export interface ReceivableAsAtRefund {
  invoiceId: string;
  number: string;
  customer: string;
  currency: string;
  /** Above 0 */
  amount: number;
  amountCzk: number;
}

export interface ReceivablesAsAtResponse {
  day: string;
  rows: ReceivableAsAtRow[];
  /** To refund at the end of the day; the totals leave it out, and the page says so */
  refunds?: ReceivableAsAtRefund[];
  /** Per currency, in the invoices' own currencies */
  totals: ReceivableAmount[];
  /** The one grand total: every row's CZK, at each invoice's own ČNB rate */
  totalCzk: number;
  /** "at each invoice's own ČNB rate" - the words the page shows beside the CZK total */
  czkRate: string;
  /** More invoices than are read at once: the list is not complete */
  truncated: boolean;
  today: string;
  /**
   * Listed invoices whose old "Paid" in the Customer Database could not be checked just now (it could not be asked):
   * they may already be paid. Absent when every listed invoice was checked.
   */
  unchecked?: number;
  /** The words the page shows when `unchecked` is given */
  uncheckedNote?: string;
}

/** Work done on the customer's open jobs not yet invoiced: shown beside the credit limit, never added to "used". */
export interface ReceivableUnbilledResponse {
  /** The selling lines' values (net, as priced), per currency, never converted */
  amounts: ReceivableAmount[];
  /** Open jobs with something not yet invoiced */
  jobs: number;
  /** The customer has more open jobs than are read (5000): the amounts are at least these */
  capped: boolean;
}

export interface ReceivableSettingsResponse {
  /** Reminders 1 and 2 sent by the app each day (only while e-mail from the app is switched on) */
  autoReminders: boolean;
  /** Reminder 1 at so many days overdue */
  reminder1Days: number;
  /** Reminder 2 at so many days overdue (more than reminder 1) */
  reminder2Days: number;
  /** Where a customer's answer goes; "" = the sender's own address */
  replyTo: string;
  /** The day automatic reminders were switched on (yyyy-mm-dd), null while off: only invoices due on or after it are reminded by the app */
  autoRemindersSince: string | null;
  /**
   * The last day the daily run skipped the reminders (yyyy-mm-dd) because no bank statement was read since the previous
   * working day, and the day of the last one read then (m5): "Skipped on <on>: no bank statement read since <since>".
   * Null while the reminders are off, or when they were never skipped.
   */
  remindersSkipped: { on: string; since: string | null } | null;
  /** Whether e-mail from the app is switched on (else nothing is sent: "E-mail from the app is switched off") */
  emailOn: boolean;
  /** A manager: may change the settings */
  canEdit: boolean;
  /** Who changed them last (e-mail), "" when never */
  updatedBy: string;
  updatedAt: string | null;
}

/** A write-off or bank charge waiting for a second manager (the Billing approvals count). */
export interface ReceivableWaitingLine {
  lineId: string;
  invoiceId: string;
  number: string;
  customerId: string;
  customer: string;
  jobNumber: string;
  currency: string;
  kind: "write_off" | "bank_charge";
  amount: number;
  reason: string;
  /** Who wrote it (e-mail) and when */
  by: string;
  at: string;
  /** The receivable's version now (what a confirm sends back) */
  version: number;
  /** The signed-in user may confirm it */
  canConfirm: boolean;
  /** Nobody can confirm it as the invoice is now (paid, credited, cancelled …), and what to do. Left out otherwise */
  confirmProblem?: string;
}

export interface ReceivableWaitingResponse {
  lines: ReceivableWaitingLine[];
}

// ─── Shipments → Managers, the Money tab (Council Outlay 11, step 4) ────────────────────────────
// The money facts of many jobs in one read (POST /internal/invoicing/operations-money). Read only: nothing
// here gathers a supplier invoice or fixes a job's rates. Money is never added across currencies.

export interface MoneyAmount {
  currency: string;
  amount: number;
}

/** A job's dates as Shipments holds them (YYYY-MM-DD or null): what chooses the ČNB rates of a job whose rates are not fixed yet. */
export interface OperationsMoneyJobDates {
  shipmentId: string;
  tradeDirection: string;
  estimatedArrival: string | null;
  estimatedDeparture: string | null;
  actualArrival: string | null;
  actualDeparture: string | null;
  /** What a Domestic or Road Department job goes by instead: its delivery */
  department?: string | null;
  plannedDeliveryDate?: string | null;
  actualDeliveryDate?: string | null;
}

/**
 * Why the currencies in `missingCurrencies` have no rate: "" - none is missing; "missing" - the job's rates are
 * known and ČNB has none for them; "not_fixed" - the job's rates are not fixed yet and its dates were not handed
 * in; "unreadable" - the job's rates could not be read (fx did not answer, or could not value the job).
 */
export type OperationsMoneyRatesNote = "" | "missing" | "not_fixed" | "unreadable";

/** Costs Breakdown's own totals in CZK at the job's rates (lib/jobCostTotals); a figure is null when a rate it needs is missing. */
export interface OperationsMoneyTotals {
  /** Selling lines ticked for Invoice */
  sellingCzk: number | null;
  /** Every estimate (the footer of the Est. column) */
  estimateCzk: number | null;
  /** The real costs filled in so far, a real cost of 0 too (the footer of the Real column) - not what profit counts: see costCzk */
  realCzk: number | null;
  /**
   * Like for like, over ONLY the buy lines with both an estimate and a real cost filled in (an amount typed, even when
   * the line comes to 0): their estimates, and their real costs. 0 and 0 when no line has both; both null when one of
   * those lines has a currency with no rate (a 0 needs none). (A real cost with no estimate is in neither: it is no
   * overrun of an estimate. An estimate typed as 0 is one: a real cost above it is.)
   */
  estimateOfRealCzk: number | null;
  realOfEstimatedCzk: number | null;
  /** What profit counts as cost: a line's real cost once its amount is filled in, even when it comes to 0, and its estimate only while the real amount is blank */
  costCzk: number | null;
  /** sellingCzk - costCzk */
  profitCzk: number | null;
  /** Profit as a percentage of selling; null also when nothing is sold */
  marginPct: number | null;
  /** The currencies with no rate known that left a figure out */
  missingCurrencies: string[];
  /** Why they have none; "" exactly when `missingCurrencies` is empty */
  ratesNote: OperationsMoneyRatesNote;
  /**
   * The job's rates are of an older ČNB fixing: the one of its date should be stored and is not (the import
   * failed - fx's ratesMissing), so its figures use the last old rate and are stale. Absent from an older answer
   */
  ratesStale?: boolean;
}

/** A supplier invoice not yet paid, booked after the day the job was first invoiced: what it bills on this job, per currency. */
export interface OperationsMoneyLateInvoice {
  id: string;
  number: string;
  supplier: string;
  /** The day it was booked (YYYY-MM-DD), as Accounts Payable shows it: its first line's Received stamp, else when the record was made */
  bookedOn: string;
  currency: string;
  amount: number;
  /** A line of it on this job is above its estimate (as Accounts Payable marks a line) */
  aboveEstimate: boolean;
}

/** The supplier invoices on a job, counted as Accounts Payable counts them. */
export interface OperationsMoneySupplierInvoices {
  /** Booked, waiting for a manager */
  toApprove: number;
  /**
   * The ids of the invoices counted in `toApprove`. An invoice with lines on several jobs is in the list of each, so
   * a count over several jobs counts these ids, each once - adding up the jobs' `toApprove` would count it per job
   */
  waitingIds: string[];
  /** Every refused invoice the job ever had: see `refusedOn` for when each was refused */
  refused: number;
  /** The day of the newest refusal among the job's refused invoices; null when none is refused (a refusal always stamps its moment) */
  lastRefusedOn: string | null;
  /**
   * The day each refused invoice was refused, oldest first (one with no moment stamped is left out), so a reader
   * counts those of its own window. Absent from an older answer
   */
  refusedOn?: string[];
  /** With an open cost claim that holds the payment; null when the cost claims could not be read */
  claimed: number | null;
  /**
   * Approved, not paid, past the due day. When the suppliers' payment days could not be read, the invoices overdue
   * by the due day stored on them are still counted (then "at least"); null only when none is and one of the
   * job's approved invoices has its due day hanging on the payment days - not known, never a 0 that isn't.
   */
  approvedOverdue: number | null;
  /** The day the oldest invoice still to approve was booked */
  oldestWaitingSince: string | null;
  /** Booked after the day the job was first invoiced (the same day is not "after"), and not paid (a paid one is history); refused ones are not among them */
  afterBilling: OperationsMoneyLateInvoice[];
}

/** A delay charge bought on a job and not sold on, in one currency. */
export interface OperationsMoneyNotRecharged extends MoneyAmount {
  /** The charge code (lib/chargeCodes) and what it reads as */
  code: string;
  label: string;
}

/** A job's estimates with no supplier invoice yet. */
export interface OperationsMoneyEstimates {
  lines: number;
  /** The day the oldest of them was entered */
  oldestSince: string | null;
  amounts: MoneyAmount[];
}

export interface OperationsMoneyJob {
  shipmentId: string;
  /** Valued selling lines NOT on an open invoice - the "work not yet invoiced" rule (lib/receivables unbilledOf: ticked or not) */
  notYetInvoiced: MoneyAmount[];
  /** Of those, the lines not ticked for Invoice - they keep the job from reading Invoiced while profit ignores them */
  untickedSelling: MoneyAmount[];
  /**
   * On a job with an open invoice: its selling lines below nothing on no invoice (a Trucking price lowered after the
   * invoice, a discount added late), per currency, as positive amounts - a credit owed to the customer until a credit
   * note gives it. They are not in `notYetInvoiced` then (nothing to bill). [] on a job with none (they go on its invoice).
   */
  creditOwed: MoneyAmount[];
  /**
   * The Prague day the late charges were added, when every line of `notYetInvoiced` was added after the job's first
   * open invoice (a charge added after invoicing): the earliest of those days. Null otherwise - nothing late, or a line
   * left off the invoice since before it.
   */
  lateChargeSince: string | null;
  /** Selling / cost lines with a value (a cost line's on the side that counts, as costCzk); null when the lines could not be read */
  sellingLines: number | null;
  costLines: number | null;
  totals: OperationsMoneyTotals;
  /** The first open customer invoice's issue day, null when none - "billed" for the rules of the Money tab */
  invoicedOn: string | null;
  /** Buy lines of the demurrage / detention / storage / waiting kinds that no selling line sells on, per charge code and currency */
  notRecharged: OperationsMoneyNotRecharged[];
  /** Supplier invoices on this job; null when they could not be read */
  supplierInvoices: OperationsMoneySupplierInvoices | null;
  /** Estimated buy lines with no supplier invoice yet (Accounts Payable's Expected); null when they could not be read */
  estimatesOpen: OperationsMoneyEstimates | null;
}

export interface OperationsMoney {
  jobs: OperationsMoneyJob[];
  /**
   * Whether the customer invoices were read: true, a job's `invoicedOn: null` and empty `notYetInvoiced` mean "none";
   * false, they mean "not known" (and no supplier invoice is said to have come after billing).
   */
  invoicesRead: boolean;
  /** Ids asked about that could not be read (no id of a job) */
  unreadable: string[];
  /** The parts that could not be read: their figures are null or empty for every job, never 0 */
  notKnown: string[];
}

/** A job with its dates as Shipments holds them: what its ČNB rates are chosen by (Co-Loading Earnings). */
export interface CoLoadingMoneyJob {
  shipmentId: string;
  tradeDirection: string;
  estimatedArrival: string | null;
  estimatedDeparture: string | null;
  actualArrival: string | null;
  actualDeparture: string | null;
  /** A Domestic or Road Department job's rates go by its delivery. */
  department?: string | null;
  plannedDeliveryDate?: string | null;
  actualDeliveryDate?: string | null;
  /**
   * The direction of the service of the sailing it is on ("import" | "export"): at which end of the route a local line
   * of the box is, so its own box lines are sorted as the sailing's Master Job's are (Review money minor 15). Its own
   * trade direction where left out. Its rates still follow its own trade direction.
   */
  boxDirection?: string;
}

/**
 * A Co-Loading box's buying lines summed (Test Council S2-01): by the box cost they stand for - Origin
 * Costs, Ocean Freight, Destination Costs, or an "extra" the box estimate never includes (demurrage,
 * detention, storage, waiting, an inspection, customs) - by whether the supplier's invoice is in, and by
 * currency (lib/coLoadingMoney boxKindOf).
 */
export interface CoLoadingBoxLine {
  kind: "origin" | "ocean" | "destination" | "extra";
  /** The supplier's invoice is in: a real cost is filled in, or the line is on a supplier invoice. Else it is an estimate only. */
  booked: boolean;
  currency: string;
  /** In that currency: the real cost once filled in, else the estimate. */
  amount: number;
}

/** A Co-Loading sailing's Master Job whose cost lines its box's booking reads, with what says at which end a local line is: its service's direction and mode. */
export interface CoLoadingMasterJobAsked {
  masterJobId: string;
  /** "import" | "export" */
  direction: string;
  /** sea_lcl | sea_fcl | air | rail | road */
  mode: string;
}

/** A Master Job's cost lines as a Co-Loading box's booking reads them (lib/coLoadingMoney masterJobBoxLines). */
export interface CoLoadingMasterJobLines {
  masterJobId: string;
  lines: CoLoadingBoxLine[];
}

/** One shipment's money as a Co-Loading sailing's Earnings tab reads it (lib/coLoadingMoney), in CZK at its own rates. */
export interface CoLoadingMoneyItem {
  shipmentId: string;
  /** Its selling rows ticked "Invoice", but for those credited in full and not invoiced again; a row that passes a Master Job's extra on counts by what it earns over the extra's cost (Test Council S2-02). */
  sellingCzk: number;
  /** Of that, the rows an open invoice was made from. */
  invoicedCzk: number;
  /**
   * What its customer is to be invoiced in all, and what of it an open invoice has (Council Outlay 19, F3): the rows of
   * sellingCzk at their full amount, those that pass a Master Job's extra on too - the revenue, where sellingCzk is what they earn.
   */
  billableCzk: number;
  billedCzk: number;
  /** Its buying lines that are inland delivery. */
  inlandCzk: number;
  /** Its other buying lines of its own: customs, insurance, storage and the like. */
  otherCzk: number;
  /** Its own freight and local-charge buying lines: NOT counted in Earnings, the sailing's box costs cover them. */
  ownBoxCzk: number;
  /** Its shares of a master job's costs: NOT counted in Earnings either. */
  masterJobCzk: number;
  /** Its selling rows that pass a Master Job's extra on (sold at cost, or copied from a share of an extra): counted in sellingCzk only by what they earn over that cost. */
  passedOnCzk: number;
  /** What the Master Job's shares they pass on cost: taken off them in sellingCzk. */
  passedOnCostCzk: number;
  /** Its own buying lines of the box's kinds (those in ownBoxCzk), summed by kind, by whether their invoice is in and by currency (Test Council S2-01). */
  ownBoxLines: CoLoadingBoxLine[];
  /** How many selling rows with a value are ticked "Invoice", and how many are not ticked. */
  sellingLines: number;
  untickedLines: number;
  /** Ticked selling rows left out of sellingCzk because their invoice was credited in full: no revenue until invoiced again, as in Job Profit. */
  creditedLines: number;
  /** Buying lines with a value (on the side that counts) whose category the catalogue does not know (counted as other costs). */
  unrecognisedLines: number;
  /** Road freight lines with a value (on the side that counts) typed by hand (not written by Trucking): the trunk haul belongs to the box's Origin Costs. */
  handRoadLines: number;
  /** Currencies with no rate: the amounts in them are left out of the figures above. */
  missingCurrencies: string[];
  /** CZK per 1 EUR at the job's own rate; null when it is not known. */
  eurRate: number | null;
}
