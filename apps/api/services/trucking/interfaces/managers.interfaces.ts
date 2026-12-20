import type { ConsignmentScope, ConsignmentStatus, TariffScope, TripStatus } from "./interfaces";

// Trucking → Managers (Council Outlay 16): what the page's Cockpit tab shows. Plain shapes; the rules
// are lib/consignmentSignals (what is wrong) and lib/managersCockpit (which card, tile and order).

/** The signal tiles; each narrows the two cards to its rows (?signal=). */
export type TruckingCockpitSignal = "noTruck" | "haulier" | "notPickedUp" | "late" | "exceptions" | "podMissing" | "podToCheck" | "noticeDue" | "toApprove" | "toTell" | "toComplete" | "nobody";

export interface TruckingCockpitTag {
  /** In the words of the Consignments list's "Needs attention"; "Nobody in Handled By…" is the cockpit's own */
  text: string;
  urgent: boolean;
  /** The signal tile that counts it */
  kind: TruckingCockpitSignal;
  /** The shipment whose claims file the tag opens; left out on every other tag */
  claimsOf?: string;
}

/** One consignment that needs someone. */
export interface TruckingCockpitRow {
  id: string;
  /** "TCZ2026000001" */
  ref: string;
  shipmentId: string;
  jobNumber: string;
  scope: ConsignmentScope;
  status: ConsignmentStatus;
  customer: string;
  /** As the Consignments list's Haulier column: an LTL delivery may have one before its pick-up does; "" when none */
  haulier: string;
  /** YYYY-MM-DD */
  pickupDate: string;
  promisedDate: string | null;
  /** The job's Handled By and Holiday Cover, by e-mail, "" for nobody; null when the job could not be read */
  handledBy: string | null;
  holidayCover: string | null;
  /** The urgent ones first */
  tags: TruckingCockpitTag[];
}

export interface TruckingCockpitList {
  /** Every row of the card, also those past the limit */
  total: number;
  rows: TruckingCockpitRow[];
}

/** The list tiles: each counts exactly the consignments of the Consignments list's view of the same name. */
export interface TruckingCockpitLists {
  pickupToday: number;
  pickupNext: number;
  onRoad: number;
  deliveryToday: number;
  atWarehouse: number;
  /** Dangerous goods and Express: not picked up, with a pick-up at most two working days ahead */
  adrSoon: number;
  expressSoon: number;
}

/** A row with two signals of one tile is counted once. */
export interface TruckingCockpitSignals {
  noTruck: number;
  haulier: number;
  notPickedUp: number;
  late: number;
  exceptions: number;
  podMissing: number;
  podToCheck: number;
  noticeDue: number;
  toApprove: number;
  toTell: number;
  toComplete: number;
  /** Live, and nobody in Handled By on its road job (Council Outlay 16, F5) */
  nobody: number;
}

/** The jobs whose Handled By is away, or is from within two working days, with nobody covering them. */
export interface TruckingCockpitAway {
  people: number;
  jobs: number;
}

/** Companies of the consignments not picked up yet that nobody screened against the sanctions lists, or not lately. */
export interface TruckingCockpitScreening {
  customers: number;
  hauliers: number;
}

export interface TruckingCockpitHauliers {
  /** What a manager can answer on the Approvals tab: profiles, changes to one, and new haulier companies */
  waitingApproval: number;
  /** Profiles not ready to be approved yet: a paper or the sanctions screening is missing */
  notReady: number;
  /** Blocked by a manager */
  blocked: number;
  /** …and the trips and partner deliveries those still have open */
  blockedOpenTrips: number;
  /** An approved insurance or licence ends within 30 days */
  expiring: number;
}

/** Updates Trucking owes the jobs. */
export interface TruckingCockpitHealth {
  /** Waiting longer than this many minutes */
  staleMinutes: number;
  waiting: number;
  /** Failed for good: a manager sends them again on the consignment */
  failed: number;
  /** On how many consignments */
  failedConsignments: number;
  /** The consignments with a failed one, the first few */
  failedOn: { id: string; ref: string }[];
}

/** What the audit line counts, in the order it shows them (Council Outlay 16, step 7). */
export type TruckingAuditKey =
  | "margin_approved"
  | "margin_refused"
  | "cover_released"
  | "price_after_order"
  | "sanctions_override"
  | "sanctions_cleared"
  | "blocked_override"
  | "papers_override"
  | "stamp_voided"
  | "stamp_backdated"
  | "pod_without_file"
  | "pod_over_remarks"
  | "pod_replaced"
  | "return_undone"
  | "notice_cleared"
  | "charges_set"
  | "cost_absorbed"
  | "haulier_extra"
  | "invoice_approved"
  | "invoice_auto_approved"
  | "invoice_rejected"
  | "paid_although"
  | "payment_taken_back"
  | "pohoda_by_hand"
  | "month_closed"
  | "internal_reversed"
  | "haulier_approved"
  | "haulier_blocked"
  | "haulier_unblocked"
  | "bank_account_changed"
  | "tariff_activated"
  | "tariff_discarded"
  | "settings_changed";

export interface TruckingAuditFigure {
  key: TruckingAuditKey;
  /** What it is called */
  label: string;
  count: number;
}

export interface TruckingAudit {
  days: number;
  items: TruckingAuditFigure[];
  /** What could not be read, in plain words: its figure is not among them */
  notKnown: string[];
}

/** One thing that happened, behind a figure of the audit line. */
export interface TruckingAuditRow {
  id: string;
  /** "TCZ2026000001", "FV 2026/0070", a haulier's or a tariff's name; "Trucking settings" */
  ref: string;
  href: string;
  who: string;
  at: string;
  what: string;
  /** The reason typed; "" when none was asked for */
  reason: string;
  /** The figures that count it: mostly one */
  keys: TruckingAuditKey[];
}

/** What was decided or overridden in a period (Owl Council 4, K25): the last 7 days, or any days asked for. */
export interface TruckingAuditList {
  /** The Prague days asked for, both included; null for the last `days` days */
  period: { from: string; to: string } | null;
  days: number;
  /** Every figure of the period with something in it, whichever one `rows` shows */
  figures: TruckingAuditFigure[];
  notKnown: string[];
  rows: TruckingAuditRow[];
  /** There were more: the newest are listed */
  capped: boolean;
}

/** A customer on the Cockpit (Owl Council 4, K18). */
export interface TruckingCockpitCustomer {
  id: string;
  name: string;
  /** Booked and not yet ready to bill */
  inWork: number;
  /** Its rows in the two cards */
  urgent: number;
  attention: number;
}

/** How the last 7 days went, the whole company's (Owl Council 4, K28), by the rules of Reports. */
export interface TruckingManagersResult {
  /** The Prague days, both included, as Reports shows them by default */
  from: string;
  to: string;
  delivered: number;
  /** Of the Road consignments delivered; null when there was none with a price */
  marginCzk: number | null;
  marginPercent: number | null;
  /** Against the first promised day, and delivered at the first attempt; null when nothing could be measured */
  onTimePercent: number | null;
  firstAttemptPercent: number | null;
  /** The consignments a manager approved below the margin floor in these days, with their margins as last approved */
  belowFloor: { consignments: number; marginCzk: number };
}

/** The numbers the pages' hints say (lib/managersLimits): from when something needs attention, is URGENT, or is shown. */
export interface TruckingManagersLimits {
  /** "14:00": the working day before a pick-up, from when it presses */
  dayBeforeFrom: string;
  noShowMinutes: number;
  /** "15:00" */
  deliveryUnstampedFrom: string;
  slotUrgentMinutes: number;
  customerUntoldUrgentDays: number;
  podMissingDays: number;
  podMissingUrgentDays: number;
  podCheckDays: number;
  podCheckUrgentDays: number;
  exceptionUrgentDays: number;
  soonDays: number;
  expiringDays: number;
  answeredDays: number;
  invoiceWaitsDays: number;
  invoiceDueDays: number;
  notTouchedDays: number;
  /** "High load": more consignments in work than this many times the team's median */
  highLoadFactor: number;
  /** An absence with nobody covering that starts within this many working days is said already */
  awaySoonDays: number;
  dueSoonDays: number;
  creditOwedDays: number;
  repricedDays: number;
  exceptionChargedDays: number;
  pohodaDays: number;
  monthCloseDay: number;
  monthEndDays: number;
  endsUrgentDays: number;
  endsSoonDays: number;
  vatCheckDays: number;
  fuelDays: number;
  gapTimes: number;
  gapDays: number;
  scoreDays: number;
  scoreAccepted: number;
  scoreOnTime: number;
  scoreLetDown: number;
  scoreLeast: number;
  spendDays: number;
  dependencePercent: number;
  laneLeast: number;
}

/** A scheduled job of Trucking that has not finished when it should have (Owl Council 4, K35). */
export interface TruckingStuckJob {
  key: string;
  /** "The daily VAT register check" */
  name: string;
  /** What is not done meanwhile */
  means: string;
  /** Its last good run (ISO); null when it never finished one */
  lastOkAt: string | null;
  /**
   * True when the job runs for the other companies and only this company's part is not done (a failure of its own):
   * `lastOkAt` is then the last run that did it, as far as is known
   */
  thisCompanyOnly?: boolean;
}

export interface TruckingManagersCockpit {
  /** When it was worked out (ISO) */
  asOf: string;
  /** The numbers the page's hints say */
  limits: TruckingManagersLimits;
  /** The Prague day it was judged by */
  today: string;
  lists: TruckingCockpitLists;
  signals: TruckingCockpitSignals;
  urgent: TruckingCockpitList;
  attention: TruckingCockpitList;
  /** Of the scope and the person asked for, whatever customer it is narrowed to; the most URGENT rows first */
  customers: TruckingCockpitCustomer[];
  /** False when the cargo claims of the jobs could not be read: none is counted */
  claimsKnown: boolean;
  /** LTL consignments that cannot be planned: our warehouse's address is not set */
  ltlWithoutHub: number;
  /** Ordered or on their way with no goods value, also where the customer gave none: the haulier's cargo cover was not checked */
  coverUnchecked: number;
  /** False when the jobs' people could not be read: "nobody" is not counted */
  peopleKnown: boolean;
  /** The e-mail of the person it is narrowed to, named by their key; "" for nobody, null when not narrowed or not known */
  person: string | null;
  /** The scheduled jobs that stopped, the whole app's; [] while all run */
  stuckJobs: TruckingStuckJob[] | null;
  /** Each null when it could not be read: not known is not zero */
  away: TruckingCockpitAway | null;
  screening: TruckingCockpitScreening | null;
  hauliers: TruckingCockpitHauliers | null;
  health: TruckingCockpitHealth | null;
  /** What the setup checklist (Trucking settings) still has "to do", by title */
  setupToDo: string[] | null;
  /** What managers decided or overrode in the last days: a count per kind, only those that happened */
  audit: TruckingAudit | null;
  /** What could not be read, in plain words */
  notKnown: string[];
}

// ---- the Approvals tab (Council Outlay 16, step 4) ------------------------------------------------

/** What waits for a manager, in the order of the page. */
export type TruckingApprovalQueue = "margin" | "notice" | "invoice" | "haulier" | "buyPrice" | "cover" | "exception" | "charges";

/** What is answered on the page itself (D14); every other row opens its record. */
export interface TruckingApprovalAct {
  kind: "margin" | "notice" | "company";
  /** The consignment, or the company waiting for Company approval (Sales → Managers) */
  id: string;
  /** A notice's key; "" otherwise */
  key: string;
}

/**
 * yours: the reader may answer it; another: four eyes, another manager must; waitsFirst: something else comes
 * first (papers missing); decided: an exception decided and not closed, listed so nothing open is out of sight.
 */
export type TruckingApprovalState = "yours" | "another" | "waitsFirst" | "decided";

export interface TruckingApprovalRow {
  /** Unique on the page */
  id: string;
  /** "TCZ2026000001", "FV 2026/0070", a haulier's or a tariff's name */
  ref: string;
  /** The customer or the haulier it is about */
  who: string;
  /** What is asked for, in a sentence */
  text: string;
  /** Who booked, entered or prepared it; "" when not known */
  by: string;
  /** Since when it waits (ISO); null when not kept */
  since: string | null;
  level: "urgent" | "attention" | null;
  state: TruckingApprovalState;
  /** Why the reader may not answer it, or what comes first; "" when they may */
  why: string;
  /** Every manager at work today is barred by four eyes (D17) */
  nobodyHere: boolean;
  /** The optional note of whoever booked it (D15) */
  note: { text: string; byName: string; at: string } | null;
  /** `withVat`: what is paid, with VAT (a haulier invoice); left out where VAT is not the question */
  amount: { value: number; currency: "CZK" | "EUR"; withVat?: true } | null;
  href: string;
  act: TruckingApprovalAct | null;
  /** What a margin is answered by (F7); null for everything else */
  margin: TruckingApprovalMargin | null;
}

/** The figures of a margin below the floor, in CZK. */
export interface TruckingApprovalMargin {
  sellCzk: number | null;
  buyCzk: number | null;
  /** The buy price is the haulier's approved invoice, not an estimate */
  buyReal: boolean;
  marginCzk: number | null;
  marginPercent: number | null;
  /** The lowest margin that needs no approval at this sell price */
  floorCzk: number | null;
  /** "" while there is no trip */
  haulier: string;
}

/** An answer given in the last 30 days. */
export interface TruckingApprovalAnswer {
  id: string;
  title: string;
  reason: string;
  byName: string;
  at: string;
  href: string;
  /** The job's Handled By could not be read when it was given, so they were not told: someone tells them */
  handlersNotTold: boolean;
}

export interface TruckingManagersApprovals {
  asOf: string;
  /** The numbers the page's hints say */
  limits: TruckingManagersLimits;
  /** Each queue's rows; null when it could not be read (not known is not zero) */
  queues: Record<TruckingApprovalQueue, TruckingApprovalRow[] | null>;
  /** Waiting for a manager now, without what waits for something else first or is decided already */
  waiting: number;
  /** Of those, the ones the reader may answer: the bell's figure (D16) */
  yours: number;
  /** Of those, the ones no manager at work today may answer: the admins' bell (Owl Council 4, K31) */
  nobody: number;
  /**
   * Whether a count is at least that: a part it is counted over was not read - a queue, the consignments, the new
   * companies, the claims, the newest invoices; for `nobody` also who is at work today. What is not counted over (the
   * holidays, the answers given) leaves the counts exact.
   */
  countsAtLeast: { yours: boolean; nobody: boolean };
  answered: TruckingApprovalAnswer[] | null;
  /** What could not be read, in plain words */
  notKnown: string[];
}

/** The queues a dispatcher may leave a note for. */
export type TruckingApprovalNoteQueue = "margin" | "cover";

export interface TruckingApprovalNote {
  text: string;
  byName: string;
  at: string;
}

/** Where a margin or goods above the cover stand, for whoever booked them (Owl Council 4, step 4). */
export interface TruckingApprovalStanding {
  /** Since when it waits (ISO) */
  since: string;
  /** The managers at work today who may answer it, by name; null when they could not be read */
  canAnswer: string[] | null;
  /** None of those at work may: the admins are told in their bell */
  nobodyHere: boolean;
}

export interface TruckingApprovalNoteView {
  note: TruckingApprovalNote | null;
  standing: TruckingApprovalStanding;
}

// ---- the Money tab (Council Outlay 16, step 5) -----------------------------------------------------

/** An amount in its own currency: amounts of different currencies are never added. */
export interface TruckingMoneyAmount {
  currency: "CZK" | "EUR";
  amount: number;
}

/** The signal tiles of the Money tab; each narrows its two cards (?signal=). */
export type TruckingMoneySignal = "overdue" | "dueSoon" | "blocked" | "toApprove" | "creditOwed" | "exceptionCharged" | "repriced" | "internalMonth" | "monthEnd" | "notInPohoda";

export interface TruckingMoneyTag {
  text: string;
  urgent: boolean;
  kind: TruckingMoneySignal;
}

/** One thing about money that needs someone: an invoice, an exception, a trip or a month. */
export interface TruckingMoneyRow {
  /** Unique on the page */
  id: string;
  /** "FV 2026/0070", "TCZ2026000001", "December 2026" */
  ref: string;
  /** The haulier or the customer it is about; "" when neither */
  who: string;
  /** What more there is to know: when it is due, why it may not be paid yet; "" when nothing */
  note: string;
  amount: TruckingMoneyAmount | null;
  /** What we pay a haulier is with VAT, what something costs or is charged for is without (Owl Council 4, F9) */
  withVat: boolean;
  /** The record the row opens */
  href: string;
  /** The urgent ones first */
  tags: TruckingMoneyTag[];
}

export interface TruckingMoneyList {
  /** Every row of the card, also those past the limit */
  total: number;
  rows: TruckingMoneyRow[];
}

/** How many, and what they come to per currency. */
export interface TruckingMoneyFigure {
  count: number;
  sums: TruckingMoneyAmount[];
}

/** The haulier costs to accrue for a month, as Reports → Month-end works them out, by where the haulier's invoice stands. */
export interface TruckingMoneyMonthEnd {
  /** "2026-12": the month being closed - the last one in the first 3 working days of a month, else this one */
  month: string;
  /** The last 3 or the first 3 working days of a month */
  closing: boolean;
  /** The month is over: the day the app closes its accrual when no manager has; null while it runs */
  closesOn: string | null;
  /** Its accrual is closed: the figures are what was stored */
  closed: boolean;
  /** Done without a price: not accrued */
  unpriced: number;
  noInvoice: TruckingMoneyFigure;
  /** An invoice is in and waits for its approval */
  waiting: TruckingMoneyFigure;
  /** Approved, not in Pohoda yet */
  approved: TruckingMoneyFigure;
}

/** What was given away or passed on this month. */
export interface TruckingMoneyMonth {
  /** "2026-12" */
  month: string;
  /** Extra pay to hauliers for exceptions we absorbed, by the day it was decided; null when not read */
  extrasAbsorbed: TruckingMoneyFigure | null;
  /** What was above the expected cost on approved invoices, by what the manager decided; null when not read */
  recharged: TruckingMoneyFigure | null;
  claimed: TruckingMoneyFigure | null;
  absorbed: TruckingMoneyFigure | null;
  /** Buy prices a manager changed after the order went out; null when not read */
  repriced: number | null;
}

export interface TruckingManagersMoney {
  /** When it was worked out (ISO) */
  asOf: string;
  /** The numbers the page's hints say */
  limits: TruckingManagersLimits;
  /** The Prague day it was judged by */
  today: string;
  /** The whole sums, whether they need someone now or not. Each null when it could not be read: not known is not zero. */
  figures: {
    /** Approved invoices we still owe, with VAT */
    toPay: TruckingMoneyFigure | null;
    /** Approved before payments were noted in this system: they may have been paid, so they are in no other figure */
    paymentNotTracked: number | null;
    /** Waiting for a manager's approval, with VAT; a credit note takes off */
    toApprove: TruckingMoneyFigure | null;
    /** What hauliers still owe back on approved invoices, without VAT */
    creditOwed: TruckingMoneyFigure | null;
    /** Exceptions charged to the customer and not closed */
    exceptionCharged: TruckingMoneyFigure | null;
    notInPohoda: number | null;
    monthEnd: TruckingMoneyMonthEnd | null;
  };
  /** Per tile: how many things it stands for and what they come to; null when its part could not be read */
  signals: Record<TruckingMoneySignal, TruckingMoneyFigure | null>;
  urgent: TruckingMoneyList;
  attention: TruckingMoneyList;
  thisMonth: TruckingMoneyMonth;
  /** What could not be read, in plain words */
  notKnown: string[];
}

// ---- the Hauliers and prices tab (Council Outlay 16, step 6) ----------------------------------------

/** The signal tiles of the Hauliers and prices tab; each narrows its two cards (?signal=). */
export type TruckingHaulierSignal = "blocked" | "sanctions" | "vat" | "papers" | "scorecard" | "lists" | "fuel" | "gaps";

export interface TruckingHaulierTag {
  text: string;
  urgent: boolean;
  kind: TruckingHaulierSignal;
}

/** A trip or a partner delivery a haulier has not finished. */
export interface TruckingOpenWork {
  /** It goes on if the haulier is blocked: confirmed or on its way. False: an order not sent or not confirmed, which then needs another haulier */
  runsOn: boolean;
  /** The trip's number; a partner delivery's consignment number */
  ref: string;
  /** The planned pick-up; a partner delivery's promised day */
  day: string;
  /** A trip's status; null for a partner delivery */
  status: TripStatus | null;
  href: string;
}

/** A haulier, a buy list, the fuel index or a lane that needs someone. */
export interface TruckingHaulierRow {
  /** Unique on the page */
  id: string;
  /** "Bravo Trans", "Bravo FTL buy", "Fuel index", "LTL to 602 00" */
  ref: string;
  /** What more there is to know: who blocked it and why, what is priced meanwhile; "" when nothing */
  note: string;
  /** The record the row opens */
  href: string;
  /** What the haulier still has open, the soonest first, when a signal is about it; at most 20 */
  work: TruckingOpenWork[];
  /** Every one of them */
  workTotal: number;
  /** The haulier of the row, to list its trips; null when the row is no haulier's */
  haulierId: string | null;
  /** The urgent ones first */
  tags: TruckingHaulierTag[];
}

export interface TruckingHaulierRows {
  /** Every row of the card, also those past the limit */
  total: number;
  rows: TruckingHaulierRow[];
}

/** A haulier whose bank account changed lately: its invoices wait for a manager until the hold ends. */
export interface TruckingBankHold {
  haulierId: string;
  name: string;
  /** "" when not known */
  changedBy: string;
  /** Prague days */
  changedOn: string;
  until: string;
  /** Null when the invoices could not be read */
  unpaidInvoices: number | null;
}

/** How much of the hauliers' cost goes to the biggest one (Owl Council 4, K32). */
export interface TruckingHaulierDependence {
  haulierId: string;
  name: string;
  /** Of the cost of what was delivered in the last limits.spendDays days; rounded down */
  percent: number;
  /** Above limits.dependencePercent */
  high: boolean;
  /** Destinations (full truck and LTL apart) with limits.laneLeast deliveries or more, every one by the same haulier; the most deliveries first, at most 20 */
  lanes: { scope: TariffScope; postcode: string; haulierId: string; name: string; deliveries: number }[];
  lanesTotal: number;
}

export interface TruckingManagersHauliers {
  /** When it was worked out (ISO) */
  asOf: string;
  /** The numbers the page's hints say */
  limits: TruckingManagersLimits;
  /** The Prague day it was judged by */
  today: string;
  /** Per tile: how many rows have the signal; null when its part could not be read */
  signals: Record<TruckingHaulierSignal, number | null>;
  urgent: TruckingHaulierRows;
  attention: TruckingHaulierRows;
  /** Hauliers in use never screened against the sanctions lists, or not lately; null when not read */
  notScreened: number | null;
  /** Null when not read */
  bankHolds: TruckingBankHold[] | null;
  /** Null when nothing was delivered at a known cost, or not read (then named in notKnown) */
  dependence: TruckingHaulierDependence | null;
  /** What could not be read, in plain words */
  notKnown: string[];
}

// ---- the tabs' badges ----------------------------------------------------------------------------------

/** The badge beside a tab's name: how many rows its URGENT card holds. */
export interface TruckingTabUrgent {
  /** The URGENT rows of the tab, not narrowed to a signal */
  urgent: number;
  /** A part of the tab could not be read: there may be more ("3+") */
  partial: boolean;
}

/** The badges of the Money and the Hauliers and prices tabs; each null when that tab could not be read at all. */
export interface TruckingManagersBadges {
  money: TruckingTabUrgent | null;
  hauliers: TruckingTabUrgent | null;
}

// ---- the Team tab (Council Outlay 16, step 8) ------------------------------------------------------

/** A road job as the hand-over takes it. */
export interface TruckingTeamJob {
  id: string;
  jobNumber: string;
  /** As stored: e-mails, "" for nobody */
  handledBy: string;
  holidayCover: string;
}

/**
 * Who answers for how much: the person in Handled By on the road jobs of the consignments in work. The counts are of
 * consignments where nothing else is said. "" is nobody: a row of its own, and no person.
 */
export interface TruckingTeamPerson {
  /** Names them in the page address instead of the e-mail (lib/personKey); "nobody" for the jobs nobody handles */
  key: string;
  /** The e-mail Handled By names, in lower case */
  handledBy: string;
  /** Still a user of the company; null when the users could not be read */
  isUser: boolean | null;
  /** In work: booked and not yet ready to bill */
  consignments: number;
  ftl: number;
  ltl: number;
  /** On the Cockpit's two cards */
  urgent: number;
  attention: number;
  /** By the Cockpit's signal tile of the same name */
  noTruck: number;
  haulier: number;
  exceptions: number;
  podMissing: number;
  /** By the Consignments list's view of the same name */
  pickupToday: number;
  pickupNext: number;
  /** Nobody of ours changed the consignment or its trip for five working days; null when not read */
  notTouched: number | null;
  /** Other people's jobs they are the Holiday Cover of */
  covers: number;
  /** Their own jobs with a consignment in work, the earliest pick-up first: all of them, though one hand-over takes at most 200 */
  jobs: TruckingTeamJob[];
  /** More than 1.5 times the median of the people with any */
  highLoad: boolean;
  /** Last day of the absence they are on today, YYYY-MM-DD; null when not away, or not read */
  awayUntil: string | null;
  /** First day of an absence that starts within two working days and names no cover */
  awayFrom: string | null;
  /** Of their jobs, those nobody covers while they are away */
  uncovered: number;
}

export interface TruckingManagersTeam {
  /** When it was worked out (ISO) */
  asOf: string;
  /** The numbers the page's hints say */
  limits: TruckingManagersLimits;
  /** The Prague day it was judged by */
  today: string;
  /** The most consignments first, nobody after anyone with as many */
  people: TruckingTeamPerson[];
  /** Consignments in work whose job Shipments no longer has: on nobody's row */
  withoutJob: number;
  /** What could not be read, in plain words */
  notKnown: string[];
}
