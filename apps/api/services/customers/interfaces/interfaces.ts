import type { MaxLen } from "encore.dev/validate";

// Plain interfaces for controllers. Never import Drizzle table types here —
// Encore's parser cannot resolve the $inferSelect generic chain.

// The closed sets the database CHECK constraints allow (schemas/*.schema.ts). Spelled out as
// literal unions so Encore validates requests against them and the web client gets them.
export type CustomerStatus = "Active" | "Prospect" | "Inactive";
export type CustomerLabel = "KEY ACCOUNT" | "STANDARD" | "TARGET CUSTOMER" | "RISK";
export type ContactRole =
  | "Purchasing / Procurement"
  | "Customer Service"
  | "Logistics Manager"
  | "Warehouse"
  | "Finance / Accounting"
  | "Sales"
  | "Management"
  | "Owner"
  // A supplier's people: who takes the orders, handles claims, sends the tariffs, and is paid.
  | "Dispatch / Operations"
  | "Claims"
  | "Pricing / Tariffs"
  | "Accounts payable";
/** Registered is the company's seat; the others are where invoices and paperwork go and goods are picked up or delivered. */
export type AddressType = "Registered" | "Billing" | "Paperwork" | "Pickup" | "Delivery" | "Warehouse";
/** The address types in the order they are listed and stored in. */
export const ADDRESS_TYPES: readonly AddressType[] = ["Registered", "Billing", "Paperwork", "Pickup", "Delivery", "Warehouse"];
/** A risk level set by hand, or "" when it is derived from the registry data. */
export type RiskLevelOverride = "" | "Low" | "Medium" | "High";
/** The language a customer is written to in (reminders, statements): Czech or English; German later. */
export type CustomerLanguage = "cs" | "en";
/** The languages the database allows (customer_language_check). */
export const CUSTOMER_LANGUAGES: readonly CustomerLanguage[] = ["cs", "en"];
export const isCustomerLanguage = (value: unknown): value is CustomerLanguage => CUSTOMER_LANGUAGES.includes(value as CustomerLanguage);
export type NoteType = "Note" | "Email" | "Call" | "Follow-up" | "Visit";
/** The last four are a supplier's papers, each with the date it is valid to. */
export type DocumentType =
  | "Contract"
  | "NDA"
  | "Power of attorney"
  | "Customs"
  | "Other"
  | "Carrier liability insurance"
  | "Transport licence"
  | "Framework agreement"
  | "Certificate";
/**
 * Credited = reversed by a credit note; Cancelled = withdrawn on its issue day (Invoicing, with a
 * manager's approval) and issued again under another number. Like Paid, neither counts as owed.
 */
export type InvoiceStatus = "Open" | "Overdue" | "Paid" | "Credited" | "Cancelled";
/** Where an entry of the customer's invoice list came from: typed in here, or posted by Invoicing (an issued invoice or credit note). */
export type InvoiceSource = "typed" | "invoicing";
/**
 * What a company is to us. A customer (shown as "Direct Account") buys our services; a haulier is a trucking subcontractor; a rail operator sells us rail
 * transport, its tariffs kept under Tariffs; a first / last mile haulier trucks containers between a port or terminal and the
 * customer (pre- and on-carriage); a shipping line sells us ocean freight, its tariffs kept under Tariffs; a co-loader is a
 * consolidator we hand LCL (groupage) cargo to; an agent is a forwarder abroad we work with; a handling agent is one a
 * Co-Loading service can name (owner's request, 30 Dec 2026). One company can have several roles.
 */
export type CustomerRole = "customer" | "haulier" | "rail_operator" | "first_last_mile_haulier" | "shipping_line" | "co_loader" | "agent" | "handling_agent";
/** The roles that make a company a supplier: every role but customer. */
export const SUPPLIER_ROLES: readonly CustomerRole[] = ["haulier", "rail_operator", "first_last_mile_haulier", "shipping_line", "co_loader", "agent", "handling_agent"];
/** Which companies a list holds: those with the customer role, or those with any supplier role. A company that is both is in each. */
export type CustomerListKind = "customers" | "suppliers";
/** The list's Sales Owner filter: the signed-in user's companies, or those with no Sales Owner. */
export type CustomerOwnerFilter = "mine" | "none";
/** The list's rating filter: 4 ★ and up, 3 ★ and up, 0–2 ★, or not rated. */
export type CustomerRatingFilter = "4" | "3" | "low" | "none";
/** Whether a company with these roles is a supplier (it may also be a customer). */
export const isSupplier = (roles: readonly CustomerRole[]): boolean => roles.some((role) => SUPPLIER_ROLES.includes(role));
/**
 * Whether a new supplier is approved: "" (approved, or never needed approval), "pending" (added from a
 * quote by a user who is no manager, waiting on Sales → Managers → Company approval) or "declined"
 * (a manager declined it: the company is deleted).
 */
export type SupplierApprovalStatus = "" | "pending" | "declined";
/** A manager's answer to a new supplier; "" until one is given. */
export type SupplierApprovalDecision = "" | "approved" | "declined";

/** A new supplier on Sales → Managers → Company approval: waiting, or answered lately. */
export interface SupplierApprovalItem {
  customerId: string;
  /** What the answer, the chat and "seen" go by: the company, or a registration of one already in the database. */
  threadId: string;
  /** It came through a registration link. */
  registered: boolean;
  /** Registered, but the company was already in the Customer Database. */
  alreadyInDatabase: boolean;
  /** That company's own name in the Customer Database (what was typed on the form may name another); "" otherwise. */
  matchedCompanyName: string;
  /** The registration link's "Who it is for" note, as its creator typed it; "" when none, or not registered. */
  linkNote: string;
  /** What it accepted on the registration form; "" and null when it did not register. */
  termsName: string;
  termsUrl: string;
  termsAcceptedAt: string | null;
  companyName: string;
  ico: string;
  dic: string;
  registeredAddress: string;
  city: string;
  country: string;
  /** ARES, or Manual for a company typed in by hand. */
  dataSource: string;
  roles: CustomerRole[];
  /** "pending" while it waits; "" once approved; "declined" once declined (the company is deleted). */
  status: SupplierApprovalStatus;
  /** The main contact given with it. */
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  /** Who asked, by e-mail as a person is recorded, and the user. */
  requestedBy: string;
  requestedByUserId: string | null;
  /** ISO. */
  requestedAt: string;
  /** The quote it was added from. */
  quoteNumber: string;
  decision: SupplierApprovalDecision;
  decidedBy: string;
  decidedAt: string | null;
  /** Why it was declined (or a note with an approval); "" when none. */
  comment: string;
  /** Whether the one who asked has opened the answer. */
  answerSeen: boolean;
}

/** Where a supplier a quote line is linked to stands, for the quotes service's send check. */
export interface SupplierApprovalState {
  id: string;
  companyName: string;
  /** "missing" when no company of this id was ever in the Customer Database. */
  status: SupplierApprovalStatus | "missing";
  /** A decline's reason. */
  comment: string;
}

/** What happens at a site: goods are picked up (loading), dropped off (delivery), or both. */
export type CustomerSiteKind = "loading" | "delivery" | "both";

export interface CustomerItem {
  id: string;
  ico: string;
  dic: string;
  companyName: string;
  legalForm: string;
  registeredAddress: string;
  city: string;
  country: string;
  /** yyyy-mm-dd, or "" when unknown */
  registrationDate: string;
  nace: string;
  /** Company analysis set by hand; "" where the derived value applies. */
  industry: string;
  typicalCargo: string;
  stability: string;
  riskLevel: RiskLevelOverride;
  dataSource: string;
  lastRegistryUpdate: string;
  status: CustomerStatus;
  /** The owner user's e-mail; without salesOwnerUserId a name typed before owners were users, or "". */
  salesOwner: string;
  salesOwnerUserId: string | null;
  label: CustomerLabel;
  creditLimit: number;
  /** The default currency the customer is billed in */
  currency: string;
  /** Up to two other currencies it may be billed in (never `currency`); billing in one asks to confirm */
  secondaryCurrencies: string[];
  paymentTerms: string;
  freightPaymentTerms: string;
  dutyPaymentTerms: string;
  /** The language its reminders and statements are written in; "en" until a manager sets it. */
  language: CustomerLanguage;
  companyWebsite: string;
  /** Where the browser loads the logo from (an API path with a short-lived token); "" when there is none. */
  logoUrl: string;
  logoSource: string;
  logoUpdatedAt: string;
  /** Of the figures typed on the shipments, not converted: the list and the page work the money out from Costs (CustomerListMoney). */
  totalRevenue: number;
  totalProfit: number;
  totalShipments: number;
  /** yyyy-mm-dd, or "" when the customer has no shipments */
  lastActivityDate: string;
  /** Never empty; "customer" for every company added before roles existed. */
  roles: CustomerRole[];
  /** A supplier's rating, 0–5 whole stars set by a manager (0 the worst); null when not rated. */
  supplierRating: number | null;
  /** Why it was given; "" when none was. */
  supplierRatingReason: string;
  /** The e-mail of who set it; "" when not rated. */
  supplierRatingBy: string;
  /** When it was set (ISO); null when not rated. */
  supplierRatingAt: string | null;
  /** Its last sanctions screening (Owl Council 2, C9); null when it was never screened. */
  screening?: CustomerScreening | null;
  /** Only in the list: when the latest Communication entry was made (ISO), null when there is none. */
  lastContactAt?: string | null;
  /** A supplier's terms and checks (what we pay it, and the VAT register checks); defaults for a company that is none. */
  supplierTerms: SupplierTerms;
  /** "pending" for a new supplier waiting for a manager's approval; "" otherwise. */
  approvalStatus: SupplierApprovalStatus;
  createdAt: string;
  updatedAt: string;
}

/** A company as its page reads it, with what the signed-in user may do with it. */
export interface CustomerDetail {
  customer: CustomerItem;
  /** Whether the signed-in user may set this company's supplier rating: a manager, and the company is a supplier. */
  canRateSupplier: boolean;
  /** Whether the signed-in user may change its payment terms and VAT / bank details: a manager, and the company is a supplier. */
  canEditSupplierTerms: boolean;
  /** Whether the signed-in user may set the company back to clear after a screening found a match (Owl Council 2, C9): a manager. */
  canClearScreening: boolean;
  /**
   * The haulier's terms were never saved here, so `customer.supplierTerms` are Trucking's copy (until the
   * one-off copy, or the first save here, keeps them in the Customer Database).
   */
  supplierTermsFromTrucking: boolean;
  /**
   * The haulier's terms were never saved here and Trucking's copy could not be read: `customer.supplierTerms`
   * may be emptier than Trucking's, so they are not to be edited until a reload can read them.
   */
  supplierTermsUnavailable: boolean;
  /**
   * Managers: the changes of the company and its contacts that could not be passed on for good, so quotes,
   * sales, shipments and trucking still show the old names; null when none, and for anyone else.
   */
  unsent: CustomerUnsent | null;
}

/** What a company and its contacts could not pass on to the services that copy their names, for good. */
export interface CustomerUnsent {
  /** How many changes */
  count: number;
  /** What, in words: "company name and account type", "contact Petr Masák" */
  what: string[];
  /** The latest error, in our own wording */
  lastError: string;
}

/** How many live companies each view of the list holds. */
export interface CustomerViewCounts {
  customers: number;
  /** Any role but customer; a company that is both is counted in each */
  suppliers: number;
  all: number;
}

/** A supplier's payment terms to us and the VAT register checks before we pay it (Council Outlay 7, step 6b). */
export interface SupplierTerms {
  /** Days we have to pay it; null until set. */
  paymentDays: number | null;
  /** The currency it is paid in (ISO code); null until set. A haulier's is CZK or EUR. */
  currency: string | null;
  vatUnreliable: boolean;
  /** Its account is published in the VAT register. */
  bankAccountPublished: boolean;
  /** yyyy-mm-dd of the last VAT register check; "" when never. */
  vatCheckedAt: string;
  /** The published accounts, normalised (a Czech account or an IBAN). */
  bankAccounts: string[];
  /** When an account was last added (ISO), and by whom (e-mail); null / "" when never. */
  bankAccountsChangedAt: string | null;
  bankAccountsChangedBy: string;
  /** How that account was confirmed (e.g. called back a number we already had) and who confirmed it; "" when not recorded. */
  bankAccountsConfirmation: string;
  bankAccountsConfirmedBy: string;
}

/** What Finance → Accounts Payable marks a supplier's invoices by: its terms, VAT register checks, approval and rating. */
export interface SupplierFacts {
  id: string;
  companyName: string;
  country: string;
  /** The VAT id as stored; "" when none. */
  dic: string;
  roles: string[];
  /** Days we have to pay it, and the currency it is paid in; null until set. */
  paymentDays: number | null;
  currency: string | null;
  vatUnreliable: boolean;
  /** Its account is published in the VAT register. */
  bankAccountPublished: boolean;
  /** yyyy-mm-dd of the last VAT register check; null when never. */
  vatCheckedAt: string | null;
  /** When an account was last added (ISO), and by which user; null when never. */
  bankAccountsChangedAt: string | null;
  bankAccountsChangedByUserId: string | null;
  /** "" approved (or never asked), "pending" waits for a manager, "declined". */
  approvalStatus: string;
  /** 0–5 stars; null when not rated. */
  rating: number | null;
}

/** What a sanctions screening found (lib/screening). */
export type ScreeningResultValue = "clear" | "possible_match" | "match";

/** A company's sanctions screening as it was recorded (Owl Council 2, C9): the app checks no list, it keeps the word of who checked. */
export interface CustomerScreening {
  result: ScreeningResultValue;
  /** The lists it was checked against, as typed: "EU, UN, OFAC". */
  lists: string;
  note: string;
  /** The e-mail of who recorded it. */
  by: string;
  /** When (ISO). */
  at: string;
  /**
   * The company was renamed, or given another VAT number or country, after this clear screening (Test
   * Council S2-14, Review money minor 11): it was of the old details, so the company is due to be
   * screened again. Left out otherwise.
   */
  changedSince?: boolean;
}

/** One screening of the company's history, newest first. */
export interface ScreeningEntry extends CustomerScreening {
  id: string;
}

/** A company's last screening as another service reads it, by id; never screened = result "" and no date. */
export interface PartyScreening {
  id: string;
  companyName: string;
  result: string;
  screenedAt: string | null;
  /** Of a company that matched, asked for by name: which of the names asked for it reads as, by its name now or one it had before. */
  nameKeys?: string[];
}

/** A screening that set a company back to clear after a match or a possible match: who, when, and why. */
export interface ScreeningClearing {
  id: string;
  customerId: string;
  companyName: string;
  /** What the screening before it had found */
  before: "possible_match" | "match";
  lists: string;
  note: string;
  byUserId: string | null;
  /** The e-mail of who cleared it */
  by: string;
  at: string;
}

export interface ScreeningsCleared {
  /** All of them in the period, whatever `limit` */
  count: number;
  /** The newest first */
  clearings: ScreeningClearing[];
}

/** One change of a supplier's rating, as it was made. */
export interface SupplierRatingEntry {
  id: string;
  /** 0–5 stars, or null when the rating was cleared. */
  rating: number | null;
  reason: string;
  /** The e-mail of who set it. */
  setBy: string;
  /** When (ISO). */
  setAt: string;
}

/** A customer as the pipeline of the sales service needs it. */
export interface CustomerPipelineItem {
  id: string;
  companyName: string;
  /** Active / Prospect / Inactive, as set by hand on the customer. */
  status: CustomerStatus;
  label: CustomerLabel;
  salesOwner: string;
  /** What the company is to us: only a company with the customer role is on the sales pipeline. */
  roles: CustomerRole[];
  createdAt: string;
}

/** A deleted (hidden) customer as the Deleted view of the Customer Database shows it. */
export interface DeletedCustomerItem {
  id: string;
  companyName: string;
  ico: string;
  city: string;
  country: string;
  label: CustomerLabel;
  status: CustomerStatus;
  /** When it was deleted (ISO). */
  deletedAt: string;
  /** Contacts and addresses hidden together with it: a restore brings them back. */
  contactCount: number;
  addressCount: number;
}

/** A company with a supplier role as another service lists it: a haulier for trucking, a rail operator, first / last mile haulier or shipping line for tariffs. */
export interface RoleCompanyItem {
  id: string;
  companyName: string;
  ico: string;
  dic: string;
  city: string;
  /** ISO 3166-1 alpha-2 as stored ("CZ" for most); "" when unknown */
  country: string;
  /** The supplier rating, 0–5 stars (0 the worst), null when not rated. For our own staff only: never shown to the supplier. */
  rating: number | null;
  /** Why it was rated so ("" when none given). Staff only, as the rating. */
  ratingReason: string;
  /** False for a supplier set "Not in use" (stored Inactive): pickers leave it out, lists and old records keep it (D16). */
  inUse: boolean;
  /** "" = approved; "pending" or "declined" in Company approval: only a lookup by id answers such a company */
  approvalStatus: string;
}

/** A customer as another service links to it: id, current name and account type. */
export interface CustomerRef {
  id: string;
  companyName: string;
  label: CustomerLabel;
  /** Whether it is a customer, a supplier, an agent… */
  roles?: CustomerRole[];
  /** The language it is written to in. */
  language?: CustomerLanguage;
  /** Who of us looks after it: an e-mail ("" for nobody), and the user's id where it is known. */
  salesOwner?: string;
  salesOwnerUserId?: string | null;
}

/** A company a name typed by hand reads as: by its name now, or by one it had before it was renamed. */
export interface NamedCustomerRef {
  id: string;
  companyName: string;
  formerNames: string[];
}

/** A contact person as another service links to it. */
export interface CustomerContactRef {
  id: string;
  customerId: string;
  /** "First Last". */
  name: string;
  email: string;
  phone: string;
  isMain: boolean;
}

export interface ContactItem {
  id: string;
  customerId: string;
  /** "First Last", for showing and for quotes and shipments. */
  name: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  role: ContactRole;
  isMain: boolean;
  createdAt: string;
  updatedAt: string;
}

/** A loading or delivery address of a customer, structured for zone pricing. */
export interface CustomerSiteItem {
  id: string;
  customerId: string;
  /** The Pickup / Delivery address (Addresses tab) the site is; null for a site from before they were linked */
  addressId: string | null;
  label: string;
  kind: CustomerSiteKind;
  street: string;
  /** Czech postcodes as 5 digits without the space ("11000"); free text for other countries. */
  postcode: string;
  city: string;
  /** ISO 3166-1 alpha-2, e.g. "CZ" */
  country: string;
  lat: number | null;
  lng: number | null;
  openingHours: string;
  /** Who to call before arriving (avizace). */
  avizaceName: string;
  avizacePhone: string;
  avizaceEmail: string;
  loadingNotes: string;
  tailLiftNeeded: boolean;
  /** At most one site per customer is the default. */
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

/** A contact's fields as its dialog showed them, sent back with a save. */
export interface ContactShown {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  role: ContactRole;
  isMain: boolean;
}

/** An address's fields as its dialog showed them, sent back with a save. */
export interface AddressShown {
  types: AddressType[];
  label: string;
  street: string;
  city: string;
  postalCode: string;
  country: string;
}

export interface NoteItem {
  id: string;
  customerId: string;
  type: NoteType;
  content: string;
  /** Who wrote it: the signed-in user's e-mail (older notes may hold a name). */
  author: string;
  /** The colleagues who went on a visit with the author, by e-mail; empty for every other type. */
  colleagues: string[];
  /** The record of the registration terms the company accepted: it can't be deleted. */
  evidence: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentItem {
  id: string;
  customerId: string;
  name: string;
  type: DocumentType;
  fileName: string;
  fileType: string;
  fileSize: number;
  /** yyyy-mm-dd the document is valid to (insurance, licence, certificate…), or "" when it does not end. */
  validTo: string;
  createdAt: string;
  updatedAt: string;
}

export interface InvoiceItem {
  id: string;
  customerId: string;
  invoiceNumber: string;
  amount: number;
  currency: string;
  /** yyyy-mm-dd, or "" */
  dueDate: string;
  status: InvoiceStatus;
  /** yyyy-mm-dd, or "" */
  issuedAt: string;
  /** Posted by Invoicing: changed only by a credit note, its payments noted on Finance → Accounts Receivable. */
  source: InvoiceSource;
  createdAt: string;
  updatedAt: string;
}

export interface AddressItem {
  id: string;
  customerId: string;
  /** What the address is used for; one address can be all of them (the seat, invoices, pick-up, …) */
  types: AddressType[];
  label: string;
  street: string;
  city: string;
  postalCode: string;
  /** ISO 3166-1 alpha-2 */
  country: string;
  createdAt: string;
  updatedAt: string;
}

/** The contact person a new customer is created with; it becomes its main contact. */
export interface NewCustomerContact {
  firstName: string;
  lastName: string;
  email?: string;
  phone?: string;
  role?: ContactRole;
}

/** One company found in ARES by its name, enough to pick it; its full record is then read by IČO. */
export interface AresSearchHit {
  ico: string;
  companyName: string;
  /** The registered address in one line, e.g. "Jankovcova 1522/53, Holešovice, 17000 Praha 7". */
  address: string;
}

export interface AresResult {
  ico: string;
  dic: string;
  companyName: string;
  legalForm: string;
  registeredAddress: string;
  city: string;
  country: string;
  registrationDate: string;
  nace: string;
  /** Street and house number, e.g. "Jankovcova 1522/53" */
  street: string;
  /** City as used in a postal address, e.g. "Praha 7" */
  postalCity: string;
  /** e.g. "170 00" */
  postalCode: string;
  /** Registered for VAT (plátce DPH) */
  vatPayer: boolean;
  /** Commercial register entry, e.g. "B 8573 vedená u Městského soudu v Praze"; "" when none */
  registerEntry: string;
  /** The commercial register did not answer: whether the company has an entry is not known */
  registerUnavailable: boolean;
  /** yyyy-mm-dd the company ceased to exist; "" while it exists */
  dissolvedOn: string;
}

/**
 * What the shipments service recomputes for a customer from its shipments. The revenue and profit are of the selling
 * and buying figures typed on the shipments, not converted: kept, but shown nowhere (the list shows CustomerListMoney).
 */
export interface CustomerRollups {
  totalRevenue: number;
  totalProfit: number;
  totalShipments: number;
  /** yyyy-mm-dd, or "" when the customer has no shipments */
  lastActivityDate: string;
}

/**
 * A company's revenue and profit in the Customer Database list: its live shipments that are not cancelled, each as its
 * Costs Breakdown works it out - the same figures as the company's own page.
 */
export interface CustomerListMoney {
  customerId: string;
  /** The company's own currency, which the amounts are converted to at each job's ČNB rates. */
  currency: string;
  /** null when one of its shipments has no figures (`unvalued`): a total that leaves something out is not shown. */
  revenue: number | null;
  profit: number | null;
  /** How many of its shipments could not be valued, and the currencies with no rate for them. */
  unvalued: number;
  missingCurrencies: string[];
}

/** A shipment's revenue, cost and profit as its Costs Breakdown works them out. */
export interface ShipmentFinancials {
  shipmentId: string;
  /** The currency of revenue / cost / profit (the one asked for). */
  currency: string;
  /** In CZK; null when an amount (or the billing currency) has no ČNB rate, or the job's rates can't be read. */
  revenueCzk: number | null;
  costCzk: number | null;
  profitCzk: number | null;
  /** In `currency` at the job's own rate; null also when that currency has no rate. */
  revenue: number | null;
  cost: number | null;
  profit: number | null;
  /** Currencies without a rate that made the totals unknown. */
  missingCurrencies: string[];
}

/** What a run of POST /customers/people/normalize did to the company's live customers and notes. */
export interface CustomerPeopleNormalizeResult {
  /** Customers with a sales owner and notes with an author that were looked at. */
  checked: number;
  /** Rows whose person is now recorded by a user's e-mail (a customer's owner also linked to that user). */
  changed: number;
  /** Values left as they are, with how many rows have each: they name no single user of the company. */
  unmatched: { field: string; value: string; count: number }[];
}

/** What a run of POST /customers/seats/normalize did to the company's live customers. */
export interface CustomerSeatNormalizeResult {
  /** Live customers looked at. */
  checked: number;
  /** Customers whose registered address, city or country now match their Registered address. */
  changed: number;
  /** Customers without a Registered address (field "registeredAddress", value the company name): left as they are. */
  unmatched: { field: string; value: string; count: number }[];
}

/** What a customer owes, for the Sales managers' cockpit (Council Outlay 6 D17). */
export interface CustomerCreditFacts {
  customerId: string;
  /** 0 = no limit set. */
  creditLimit: number;
  currency: string;
  /** Unpaid (Open / Overdue) invoices, summed per currency. */
  unpaid: { currency: string; amount: number }[];
  overdueCount: number;
  /** The due day of the oldest overdue invoice; null for none. */
  oldestOverdueDue: string | null;
}

/** Whom a payment reminder goes to: the customer's contact with the role Accounts payable, else Finance / Accounting, else the main contact. */
export interface ReminderContact {
  name: string;
  email: string;
  role: string;
}

/** What Finance → Accounts Receivable (the invoicing service) shows of a customer an invoice is billed to. */
export interface CustomerReceivableFacts {
  id: string;
  companyName: string;
  /** The Sales Owner's e-mail ("" when none) and user. */
  salesOwner: string;
  salesOwnerUserId: string | null;
  paymentTerms: string;
  /** 0 = no limit set; in `currency`. */
  creditLimit: number;
  currency: string;
  /** Null when no such contact has an e-mail. */
  reminderTo: ReminderContact | null;
  /** The language its reminders and statements are written in. */
  language: CustomerLanguage;
  /** Deleted from the Customer Database (an invoice may still name it); its contacts as they were when it was deleted. */
  deleted: boolean;
}

/** A customer's list entry of an issued invoice, as Accounts Receivable asks for it. */
export interface CustomerInvoiceStatusItem {
  invoiceId: string;
  /** Null when the customer's list has no live entry of it. */
  status: InvoiceStatus | null;
  /** yyyy-mm-dd of its last payment as Accounts Receivable sent it; null when none. */
  paidOn: string | null;
}

/** The credit warning on a new quote or shipment (Council Outlay 10 D21): a warning only, never a stop. */
export interface CustomerCreditWarning {
  customerId: string;
  companyName: string;
  /** 0 = no limit set; in `currency`. */
  creditLimit: number;
  currency: string;
  paymentTerms: string;
  /** The payment terms ask for payment before the service. */
  prepayment: boolean;
  /** Left to pay on unpaid invoices, per currency, never converted. */
  unpaid: { currency: string; amount: number }[];
  overdueCount: number;
  /** The due day of the oldest overdue invoice; null for none. */
  oldestOverdueDue: string | null;
  /**
   * Work not yet invoiced (Finance → Accounts Receivable): the valued selling lines on the customer's open jobs that
   * are on no issued invoice, per currency, never converted. Shown beside the limit, never added to what is owed.
   */
  unbilled: { currency: string; amount: number }[];
  /** How many open jobs have such lines. */
  unbilledJobs: number;
  /** False when Invoicing could not be asked: `unbilled` is then empty and says nothing. */
  unbilledKnown: boolean;
}

// ── Main search (the app-wide search in the top bar) ──────────────────────────

/** GET /search/customers: the typed text and how many rows to give. */
export interface SearchCustomersRequest {
  /** What was typed; fewer than 2 characters (trimmed) give no rows. */
  q: string & MaxLen<200>;
  /** Rows to give: 5 when left out, 1 to 50. */
  limit?: number;
}

/** A company (customer or supplier) found by the main search. */
export interface SearchCustomerItem {
  id: string;
  companyName: string;
  ico: string;
  city: string;
  country: string;
  /** As the customer list gives them, e.g. ["customer"] or ["haulier", "customer"]. */
  roles: string[];
  /**
   * The first live contact the words found, when the company was found only through one of its
   * contacts (by name, e-mail or phone); null when its own name, IČO, DIČ or city matched.
   */
  matchedContact: { id: string; name: string; email: string } | null;
}

export interface SearchCustomersResponse {
  /** The newest matching companies, at most `limit`. */
  items: SearchCustomerItem[];
  /** How many companies match in all. */
  total: number;
}
