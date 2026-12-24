import type { MaxLen } from "encore.dev/validate";
import type { StoredFx } from "../lib/quoteFx";
import type { ServiceLevelCode } from "../../trucking/interfaces/interfaces";
import type { CoLoadingBoardSailing } from "../../shipments/interfaces/interfaces";
// Plain interfaces for controllers. Never import Drizzle table types here.

/**
 * A sales quote as the Sales screens get it: the document, and the lifecycle facts the server
 * owns, as typed fields. Times are ISO strings, days are YYYY-MM-DD.
 */
export interface SalesQuoteItem {
  id: string;
  quoteNumber: string;
  /**
   * The quote's fields. Two shapes share this column: sales quotes (QCZ…, keyed by field name
   * like `quoteStatus`, `buyingLines`) and older quotes keyed by column label ("POL", …), so it
   * stays an open object here; each client reads the shape it wrote.
   */
  data: unknown;
  terms: string;
  createdAt: string;
  updatedAt: string;
  /** The version of the document. A save names the one it is based on. */
  dataVersion: number;
  /** The status as stored. */
  status: string;
  /** The status to show: "expired" for a Quoted or Feedback quote whose validity has passed. */
  effectiveStatus: string;
  /** The statuses the quote may be set to now, in menu order. */
  allowedTransitions: string[];
  substatus: string | null;
  lostReason: string | null;
  lostComment: string | null;
  customerId: string | null;
  /** The last sending. */
  sentAt: string | null;
  firstSentAt: string | null;
  decidedAt: string | null;
  validUntil: string | null;
  /** When the customer last heard from us: the last recorded contact, else the last sending. */
  lastContactAt: string | null;
  followUpDue: boolean;
  ownerUserId: string | null;
  /** The owner user's current e-mail; the stored label when the owner is not linked to a user. */
  ownerName: string;
  /** The owner as text, as stored: the owner user's e-mail, or what old quotes had instead of a user. */
  ownerLabel: string;
  shipmentId: string | null;
  shipmentJobNumber: string | null;
  /**
   * What the quote earns on road transport and whether that is enough: worked out on every read
   * for a quote whose serviceType is "Road" or that has a line priced from a trucking tariff;
   * null for any other quote.
   */
  roadMargin: RoadMargin | null;
  /**
   * Why the quote cannot go out (Ready to Send, Quoted) or be Won without going out, as it is now:
   * a margin below its floor no approval covers, or heavy pieces the warehouse has not approved.
   * Null when nothing holds it. Shipments and Invoicing ask it before making the quote binding.
   */
  sendBlocked: string | null;
  /** What the signed-in user may do with this quote. */
  permissions: {
    /**
     * Whether the user may change the quote - its data, prices, status, validity, follow-ups, or
     * revise it: the person in Quoted by, or a manager. Everybody else reads it.
     */
    canEdit: boolean;
    /** Why not, when they may not - the sentence to show, finishing "QCZ… - …", which says who can. */
    editBlockedReason?: string;
    /** any: reassign freely. own: hand over or give up. claim: take for themselves. none: nothing. */
    canChangeOwner: "any" | "own" | "claim" | "none";
    /** Why not, when canChangeOwner is none - the sentence to show: the quote is closed, or the user would have to be a manager. */
    ownerChangeBlockedReason?: string;
    /** Whether the user may delete the quote as it stands. */
    canDelete: boolean;
    /**
     * Why not, when they may not - the sentence to show, finishing "QCZ… - …": a shipment is
     * linked to the quote, the quote is past being a Draft that never went out (it stays for the
     * reports), or the user would have to be a manager.
     */
    deleteBlockedReason?: string;
    /**
     * What stops the delete, when something does: `shipment` and `status` stop everybody, so a
     * screen says why; `role` stops only this user.
     */
    deleteBlockedBy?: "shipment" | "status" | "role";
    /** Whether the user may approve a margin below the Trucking margin floor (a manager). */
    canApproveMargin: boolean;
  };
  /**
   * On the reads of one quote - opening it, a save's and an action's answer: the next sailings of
   * the Co-Loading service a Sea LCL quote names (data.coLoadingServiceId), asked of Co-Loading
   * as the quote is read; null for any other quote. Left out of lists.
   */
  nextSailings?: QuoteNextSailings | null;
}

/**
 * A Sea LCL quote's Co-Loading service and its next sailings (Council Outlay 14, C7), as
 * Co-Loading has them when the quote is read: what the "Next sailings" card in Routing shows. No money.
 */
export interface QuoteNextSailings {
  /** The service the quote names: the sailings are this one's. */
  serviceId: string;
  /**
   * open: the service is open, its sailings below; gone: it is closed, or the company has no such
   * service; unavailable: Co-Loading could not be read just now, so nothing is known.
   */
  state: "open" | "gone" | "unavailable";
  /** The service's name; "" unless open. */
  serviceName: string;
  /** Its sailings still to come, the soonest first, at most three, as the board of sailings shows them; none unless open. */
  sailings: CoLoadingBoardSailing[];
}

/** One package line of a quote, as the quote's document holds it (data.packages): sizes in cm, the weight per piece in kg. */
export interface QuotePackageLine {
  qty?: number;
  /** The package type: "Pallets", "Cartons". */
  type?: string;
  length?: number;
  width?: number;
  height?: number;
  weight?: number;
  stackable?: boolean;
}

/** The road transport of a quote as the Sales editor enters it (data.road; the editor's key). */
export interface QuoteRoadInput {
  /** CZ PSČ as typed ("110 00"); the server normalises it for pricing. */
  fromSiteId: string | null;
  fromPostcode: string;
  toSiteId: string | null;
  toPostcode: string;
  /** null date = "today" when pricing. */
  pickupDate: string | null;
  pickupTime: string | null;
  scope: "LTL" | "FTL" | "LINEHAUL";
  pieces: number;
  palletPlaces: number;
  ldm: number;
  weightKg: number;
  cbm: number;
  extras: {
    adr: boolean;
    tailLift: boolean;
    avizace: boolean;
    timeWindow: boolean;
    b2c: boolean;
    nonStackable: boolean;
    waitingHours: number;
    declaredValueCzk: number | null;
  };
}

/** What the last pricing from the trucking tariffs gave (data.roadPricing; the server's key). */
export interface QuoteRoadPricing {
  ratedAt: string;
  serviceLevel: ServiceLevelCode;
  serviceLabel: string;
  promisedDate: string | null;
  promisedTime: string | null;
  promiseNote: string;
  /** The sell list prices fuel by the monthly index, so the booking sets it again (Test Council S12-12); absent on a quote priced before this was recorded */
  fuelByIndex?: boolean;
  sell: { tariffId: string; tariffName: string; tariffVersionId: string; versionNo: number; currency: "CZK" | "EUR"; total: number; totalCzk: number };
  buy: {
    haulierCustomerId: string;
    haulierName: string;
    tariffVersionId: string;
    versionNo: number;
    currency: "CZK" | "EUR";
    total: number;
    totalCzk: number;
    preferred: boolean;
  } | null;
}

/** A manager's approval of a margin below the floor (data.marginApproval; the server's key). */
export interface QuoteMarginApproval {
  byUserId: string;
  /** Who approved, by e-mail (older approvals recorded the display name). */
  byName: string;
  at: string;
  reason: string;
  /** The margin that was approved. */
  marginCzk: number;
  marginPercent: number | null;
  /**
   * What the quote was when approved: a change of any of these ends the approval (Council Outlay 6
   * D10). Absent on approvals given before it was recorded, which only the margin ends.
   */
  basis?: QuoteMarginApprovalBasis;
}

export interface QuoteMarginApprovalBasis {
  customerId: string | null;
  serviceType: string;
  containers: number;
  /** The Sales Owner as the quote mirrors it (data.salesOwner). */
  salesOwner: string;
  /** The quote's Valid until then; a later one needs a new approval. */
  validUntil: string | null;
}

/**
 * The warehouse inquiry of a quote (data.warehouseInquiry; the server's key): pieces of 12.5 t or
 * more have no handling rate, so Sales asks the warehouse, which approves with a price per piece
 * or rejects with a reason.
 */
export interface QuoteWarehouseInquiry {
  id: string;
  /** pending | approved | rejected */
  status: "pending" | "approved" | "rejected";
  /** Pieces of 12.5 t or more asked about. */
  pieces: number;
  /** The shipment's gross weight when asked, kg. */
  grossWeightKg: number;
  /** What Sales wrote with the question. */
  note: string;
  requestedById: string;
  /** Who asked, by e-mail (older inquiries recorded the display name). */
  requestedByName: string;
  /** ISO */
  requestedAt: string;
  decidedById: string | null;
  /** Who answered, by e-mail (older answers recorded the display name). */
  decidedByName: string | null;
  decidedAt: string | null;
  /** Approved: the extra handling per piece, EUR. */
  priceEurPerPiece: number | null;
  /** The manager's comment; the reason of a rejection. */
  comment: string;
  /** When the one who asked opened the answer (it then leaves the bell). */
  answerSeenAt: string | null;
}

/** A warehouse inquiry with the quote it is about, as the warehouse and the bell list it. */
export interface QuoteWarehouseInquiryItem {
  quoteNumber: string;
  /** The quote's status as stored. */
  quoteStatus: string;
  customerName: string;
  serviceType: string;
  /** Where from and to, as the quote names them (POL / origin, POD / destination). */
  from: string;
  to: string;
  /** The quote owner's e-mail, as SalesQuoteItem.ownerName. */
  ownerName: string;
  inquiry: QuoteWarehouseInquiry;
}

/** The margin of a road quote against the Trucking margin floor. Amounts in CZK. */
export interface RoadMargin {
  /** The freight mode whose guardrail the quote is judged against ("Road", "Sea FCL", ...). */
  mode: string;
  sellingCzk: number;
  buyingCzk: number;
  /** null when a line could not be converted to CZK (see problem). */
  marginCzk: number | null;
  /** null when nothing is sold. */
  marginPercent: number | null;
  floorPercent: number;
  floorMinCzk: number;
  /** Trucking's floor could not be read (Road): the two figures above are a stand-in, and the quote waits. */
  floorUnavailable: boolean;
  belowFloor: boolean;
  approval: QuoteMarginApproval | null;
  /** The approval covers the margin as it is now: it is the same or better than the one approved. */
  approvalValid: boolean;
  /** belowFloor && !approvalValid: the quote is not sent until a manager approves. */
  needsApproval: boolean;
  /** Why the margin cannot be worked out, e.g. "No ČNB rate for EUR on 2026-10-15". */
  problem: string | null;
  /** Selling with no buying lines: the margin cannot be judged, so it needs approval (D5). */
  noBuying: boolean;
  /** Why an approval no longer covers the quote, beyond the margin getting worse; null when it does or there is none. */
  approvalEnded: string | null;
}

/** What the shipments service knows about one quote reference. */
export interface QuoteShipmentsItem {
  quoteNumber: string;
  /** EVERY live shipment whose Sales Number is this reference, oldest first; none = no shipment names the quote any more. */
  shipments: { id: string; jobNumber: string }[];
  /** One of them that was created from the quote: it makes an open quote Won. */
  wonByShipmentId?: string;
}

/** A quote after it was brought in step with its shipments. */
export interface QuoteShipmentsResult {
  quoteNumber: string;
  /** False when the reference is not a live sales quote: nothing was written and the fields below are empty. */
  found: boolean;
  /** The shipment the quote is linked to now: the oldest that names it. */
  shipmentId: string | null;
  shipmentJobNumber: string | null;
  /** The status the quote shows now ("expired" for a Quoted or Feedback quote whose validity has passed). */
  status: string | null;
  /** This call made the quote Won. */
  becameWon: boolean;
  /** The status the quote returned to because the last shipment of a Won that a shipment had made is gone. */
  revertedTo: string | null;
  /** Why the shipment created from the quote did not make it Won. */
  note: string | null;
}

/** What the company's sales quotes say about one customer, for the pipeline of the sales service. */
export interface CustomerQuoteFacts {
  customerId: string;
  /** A quote for this customer went out: it has a sent date, or a status that proves it (quoted, feedback, revised, won, a stored expired). */
  hasSentQuote: boolean;
  /** How many did. */
  sentQuotes: number;
  /** When the first of them went out - for a quote without a sent date, when it was created. Null when none went out. */
  firstSentAt: string | null;
  /** Whether firstSentAt is a recorded sending, not a creation date standing in for one. */
  firstSentAtKnown: boolean;
  /** How many of the sent quotes have no sent date. */
  sentQuotesWithoutDate: number;
  /** The last write of any quote for this customer. */
  lastActivityAt: string;
}

/** A rep's question to a manager about a margin below the floor, as the API hands it out (Council Outlay 6, step 3). */
export interface QuoteMarginInquiryItem {
  id: string;
  quoteNumber: string;
  status: "pending" | "approved" | "rejected" | "withdrawn";
  reason: string;
  note: string;
  /** When the customer needs the answer (ISO); null when not said. */
  needsBy: string | null;
  competitorPrice: string;
  volume: string;
  requestedById: string;
  /** The one who asked, by e-mail as the users have it now. */
  requestedByName: string;
  requestedAt: string;
  /** The quote's margin when they asked. */
  snapshot: { sellingCzk: number; buyingCzk: number; marginCzk: number | null; marginPercent: number | null; floorPercent: number; floorMinCzk: number };
  /** The owner's manager who is told; "" when nobody is set and the admins are told. */
  notifyName: string;
  /** Waiting long: 4 office hours without an answer, or "needs it by" close. One the admins were told at once is not, until then. */
  escalated: boolean;
  /** Office minutes (08:00-17:00 on working days) it has waited, or waited until it was answered. */
  waitedOfficeMinutes: number;
  decision: "approve" | "counter" | "reject" | null;
  decidedByName: string;
  decidedAt: string | null;
  /** The margin the approval covers (that one or better); null for none. */
  approvedMarginCzk: number | null;
  approvedMarginPercent: number | null;
  comment: string;
  /** The manager who answered had asked, or owns the quote (allowed and shown). */
  selfDecision: boolean;
  answerSeenAt: string | null;
}

/** A question in the managers' Quote Inquiries list, with the quote it is about as it is now. */
export interface QuoteMarginInquiryRow {
  inquiry: QuoteMarginInquiryItem;
  customer: string;
  ownerName: string;
  serviceType: string;
  /** The quote's status as shown; "" when the quote is gone. */
  quoteStatus: string;
  /** The quote's road margin as it is now; null when the quote is gone or has none. */
  margin: RoadMargin | null;
}

/** One quote as the Sales managers' cockpit judges it (the sales service reads these, Council Outlay 6). */
export interface SalesManagersQuoteFact {
  quoteNumber: string;
  /** The status as stored, and as shown (Expired once the validity of a Quoted / Feedback quote passed). */
  status: string;
  shownStatus: string;
  /** The freight mode as the quote stores it ("Sea FCL", "Air", "Road"…); "" when none. */
  serviceType: string;
  customer: string;
  customerId: string | null;
  ownerUserId: string | null;
  /** The owner's e-mail as the users have it now, else the label stored; "" for no owner. */
  ownerName: string;
  createdAt: string;
  firstSentAt: string | null;
  decidedAt: string | null;
  validUntil: string | null;
  /** When the customer last heard from us: the last contact, else the sending, else the creation. */
  lastContactAt: string | null;
  followUpDue: boolean;
  shipmentId: string | null;
  /** The cargo ready date (YYYY-MM-DD) the quote names; null for none. */
  readyDate: string | null;
  /** The quote's selling and margin in CZK, worked out as the editor does (lib/quoteMargin). */
  sellingCzk: number;
  marginCzk: number | null;
  marginPercent: number | null;
  /** Why the margin cannot be worked out (a ČNB rate missing); null when it can. */
  marginProblem: string | null;
  /** A margin below its freight mode's floor that no approval covers: the quote cannot be sent. */
  belowFloor: boolean;
  /** The revision of a Won quote (it stays Won while its prices are changed). */
  wonRevision: boolean;
  /** When the quote got the status it has now (its history), else when it was created. */
  statusSince: string;
  /** When a manager approved the margin, while that approval covers it; null otherwise. */
  approvalAt: string | null;
  /** Why an approval on the quote no longer covers it ("the customer changed", "the margin got worse"); null when none or it does. */
  approvalLapsed: string | null;
  /** What the customer owes, when it is a customer record: overdue invoices, and how far unpaid ones exceed the credit limit. */
  credit: { overdueCount: number; oldestOverdueDue: string | null; overLimitCzk: number | null } | null;
  /** The warehouse's heavy-piece question on the quote, when there is one. */
  warehouseInquiry: { status: "pending" | "approved" | "rejected"; requestedAt: string } | null;
  /** A rep's question to a manager about the margin that waits for an answer, when there is one. */
  marginInquiry: {
    requestedAt: string;
    needsBy: string | null;
    /** Waiting long: 4 office hours passed, or "needs it by" close (not merely addressed to the admins). */
    escalated: boolean;
    waitedOfficeMinutes: number;
    /** The margin in CZK the rep asked about. */
    askedMarginCzk: number | null;
  } | null;
}

export interface SalesManagersFacts {
  /** YYYY-MM-DD, Prague: the business day the facts are judged on. */
  today: string;
  quotes: SalesManagersQuoteFact[];
  /** More quotes matched than were read: the cockpit says so. */
  capped: boolean;
  /** The margin questions of the last AUDIT_DAYS days (the cockpit's audit line). */
  audit: {
    days: number;
    asked: number;
    approved: number;
    counter: number;
    rejected: number;
    withdrawn: number;
    selfApprovals: number;
    /** Waiting now with the admins told (no manager set, 4 office hours, or "needs it by" close). */
    escalated: number;
    /** Median office minutes from asking to the answer; null when none was answered. */
    medianOfficeMinutesToDecide: number | null;
  };
  /** The team's figures of the last TEAM_DAYS days (the cockpit's team line). */
  team: {
    days: number;
    won: number;
    lost: number;
    /** Quotes first sent, a revision not counted again */
    sent: number;
    medianHoursToFirstSent: number | null;
    lostReasons: { reason: string; count: number }[];
    /** Margin questions asked, and how many were approved and rejected, in the same days. */
    asked: number;
    approved: number;
    rejected: number;
  };
  /** Margin questions waiting on a quote that can no longer be sent (deleted, Quoted, Lost, …): Sales References. */
  inquiriesOnClosedQuotes: string[];
  /** Answers of the last 30 days nobody opened whose asker left and whose quote has no Sales Owner who is a user: Sales References. */
  answersNobodyReceived: string[];
}

/** An open quote of a customer: not decided and not expired. Its value is worked out by the web, from these parts of its document. */
export interface CustomerOpenQuote {
  customerId: string;
  quoteNumber: string;
  status: string;
  validUntil: string | null;
  /** The quote's currency as stored; "" when it stores none. */
  currency: string;
  /** ČNB rates and ROE % stored when the quote was sent (data.fx); null for a draft. */
  fx: StoredFx | null;
  /** Rates older quotes stored from the retired weekly sheet (data.rates), as stored. */
  rates: unknown;
  /** The selling lines (data.sellingLines), as stored. */
  sellingLines: unknown;
}

/** A status a sales quote can be set to. */
export type SettableQuoteStatus = "draft" | "ready_to_send" | "quoted" | "feedback" | "revised" | "won" | "lost";

/**
 * A status a sales quote can show: one it can be set to, Expired (its validity has passed), or
 * Replaced (it was revised, and its revision QCZ…-R1 took its place).
 */
export type ShownQuoteStatus = SettableQuoteStatus | "expired" | "replaced";

// ─── The quotes' chat (one thread per original Sales Reference) ───────────────

/** A file sent with a chat message. */
export interface QuoteCommentAttachment {
  id: string;
  fileName: string;
  fileSize: number;
  fileType: string;
  /** A download link with a short-lived token. */
  contentUrl: string;
}

/** One message of a quote's chat. */
export interface QuoteCommentItem {
  id: string;
  /** The Sales Reference it was written on (the original or one of its revisions). */
  quoteNumber: string;
  /** The thread: the original Sales Reference every revision shares. */
  threadRef: string;
  authorId: string;
  /** Who wrote it, by display name (the e-mail for a user with none), for reading only: `authorId` tells who it is. */
  authorName: string;
  message: string;
  createdAt: string;
  attachments: QuoteCommentAttachment[];
  /** On the reader's own messages: a colleague has opened the chat since it was sent. */
  readByOthers: boolean;
  /** When its writer crossed it out; null while it stands. */
  struckAt: string | null;
}

/** Unread messages of a thread for the signed-in user. */
export interface QuoteCommentUnreadItem {
  threadRef: string;
  unread: number;
}

/** A message that tags the signed-in user (the bell). */
export interface QuoteCommentMentionItem {
  id: string;
  quoteNumber: string;
  threadRef: string;
  /** Who wrote it, by display name (the e-mail for a user with none), for reading only: a name is no identity. */
  authorName: string;
  message: string;
  createdAt: string;
  /** Not read yet (the thread not opened since); read ones stay 7 days from when they were written. */
  unread: boolean;
}

/** What a run of POST /quotes/people/normalize did to the company's live sales quotes. */
export interface QuotePeopleNormalizeResult {
  /** Quotes that name an owner (a user or a typed text). */
  checked: number;
  /** Quotes whose owner is now recorded by the owner user's e-mail (and linked to that user). */
  changed: number;
  /** Owner texts left as they are, with how many quotes have each: they name no single user of the company. */
  unmatched: { field: string; value: string; count: number }[];
}

/**
 * Who a sales quote is for: these keys of its document (SalesQuoteItem.data). While the quote is
 * open (Draft, Ready to Send, Revised, or the revision of a Won quote) the texts follow the
 * Customer Database by the ids; once it went out they stay as they were sent.
 */
export interface QuoteCustomerFields {
  /** The customer record (Customer Database). */
  customerId?: string;
  /** Its company name: set by the server from the record when customerId names one. */
  customerName?: string;
  /** Its account type (KEY ACCOUNT, STANDARD, …): set by the server like customerName. */
  customerLabel?: string;
  /**
   * The contact person picked from the customer's contacts. A save checks that it is a contact of
   * the quote's customer and stores the contact's current name, e-mail and phone with it. Null or
   * "" = the contact was typed by hand (or there is none): stored as "", and then never linked by
   * name. Left out, the stored link is kept while the customer and the contact name stay the same;
   * a changed contact name counts as typed by hand. Absent in a stored quote = from before contacts
   * were linked (only POST /quotes/links/normalize links those by name).
   */
  customerContactId?: string | null;
  customerContact?: string;
  customerEmail?: string;
  customerPhone?: string;
}

/** What a run of POST /quotes/links/normalize did to the company's open sales quotes. */
export interface QuoteLinksNormalizeResult {
  /** Open quotes that name a customer record. */
  checked: number;
  /** Quotes whose customer, contact or supplier copies were brought up to date, or whose contact got linked. */
  changed: number;
  /**
   * What could not be linked, with how many quotes have each: "customer" = the record the quote
   * names is deleted (the name stays); "customerContact" = a contact name that is no single contact
   * of the customer, as "name (customer)".
   */
  unmatched: { field: string; value: string; count: number }[];
}

// ── Main search (the app-wide search in the top bar) ──────────────────────────

/** GET /search/quotes: the typed text and how many rows to give. */
export interface SearchQuotesRequest {
  /** What was typed; fewer than 2 characters (trimmed) give no rows. */
  q: string & MaxLen<200>;
  /** Rows to give: 5 when left out, 1 to 50. */
  limit?: number;
}

/** A sales quote found by the main search. */
export interface SearchQuoteItem {
  id: string;
  quoteNumber: string;
  customerName: string;
  customerId: string | null;
  /** The status as the Quotes list shows it: "expired" for a Quoted or Feedback quote whose validity has passed. */
  status: string;
  /** Where it loads: its port of loading, else its Origin. */
  pol: string;
  /** Where it discharges: its port of discharge, else its Destination. */
  pod: string;
  /** YYYY-MM-DD; null when not set. */
  validUntil: string | null;
  /** The owner user's e-mail; for an old quote not linked to a user, its owner text; "" for none. */
  ownerEmail: string;
}

export interface SearchQuotesResponse {
  /** The newest matching quotes, at most `limit`. */
  items: SearchQuoteItem[];
  /** How many quotes match in all. */
  total: number;
}
