// Every limit Trucking → Managers judges by, in one place (Owl Council 4, step 7): from when something needs attention or
// is URGENT, how far ahead and back a tab looks, how long an answer stays. The rules import them from here, and the pages'
// hints take the numbers from the server (managersLimits below), so a hint never says another number than the rule.
// Two are the whole app's road rules and stay in lib/roadWork: 14:00 the working day before, and the no-show's 2 hours.

import { AWAY_SOON_WORKING_DAYS, HIGH_LOAD_FACTOR } from "../../../lib/cockpitPeopleRules";
import { NO_SHOW_AFTER_PICKUP_TIME_MINUTES, URGENT_DAY_BEFORE_FROM } from "../../../lib/roadWork";
import type { TruckingManagersLimits } from "../interfaces/managers.interfaces";

// ---- the consignments (lib/consignmentSignals, consignmentRules) -----------------------------------

/** A margin nobody answered for so long is URGENT (Owl Council 4, K8). */
export const MARGIN_URGENT_WORKING_DAYS = 1;
// The exceptions' clocks count working days (D8): one recorded on a Friday evening is not URGENT on Sunday.
/** An exception not decided needs attention from this many working days after it was recorded… */
export const EXCEPTION_ATTENTION_WORKING_DAYS = 1;
/** …and is URGENT from this many. A decided one not closed needs attention after 1 working day from the decision, never urgent. */
export const EXCEPTION_URGENT_WORKING_DAYS = 2;
/** Damage, a shortage or a refusal needs attention at once, and is URGENT from this many working days: the haulier must be told in time. */
export const DAMAGE_URGENT_WORKING_DAYS = 1;
/** Working days after the delivery when a missing POD shows in "POD missing" and in Needs attention. */
export const POD_MISSING_WORKING_DAYS = 2;
/** POD missing turns URGENT this many working days after the delivery (it holds the job's Billing). */
export const POD_MISSING_URGENT_WORKING_DAYS = 5;
/** A POD nobody checked is a manager's from this many working days after it came in, and URGENT from the second (D12). */
export const POD_CHECK_ATTENTION_WORKING_DAYS = 1;
export const POD_CHECK_URGENT_WORKING_DAYS = 3;
/** A delivery promised today and not stamped is asked about from this Prague minute, 15:00 (D9). */
export const DELIVERY_UNSTAMPED_FROM = 15 * 60;
/** LTL goods at our warehouse with no onward trip are asked about this many working days before the promised day (D11). */
export const HUB_ONWARD_WORKING_DAYS = 2;
/** Goods picked up this many working days ago with no promised day can never turn Late. The day can be given only before the pick-up, so it is asked for then too. */
export const NO_PROMISE_WORKING_DAYS = 2;
/** An Express pick-up of the next working day, not confirmed by this Prague minute (12:00), is URGENT: there is no day to lose. */
export const EXPRESS_NOT_CONFIRMED_FROM = 12 * 60;
/** A delivery slot that ended with no delivery needs attention at once, and is URGENT after this many minutes (Owl Council 4, K16). */
export const SLOT_MISSED_URGENT_MINUTES = 60;
/** What the customer is to be told needs attention at once, and is URGENT this many working days after we knew (Owl Council 4, K17). */
export const CUSTOMER_UNTOLD_URGENT_WORKING_DAYS = 1;
/** Minutes since midnight from which goods with no loading hour, on a pick-up run that has left, are asked about. */
export const RUN_NO_SHOW_FROM = 16 * 60;
/** A pick-up run at our warehouse whose goods have no gate-in is asked about from this many hours after it arrived (Owl Council 4, F3), and is URGENT from the next working day. */
export const NOT_GATED_IN_HOURS = 2;
/** How far ahead the ADR and Express tiles look (D3): far enough to find another truck. */
export const SOON_WORKING_DAYS = 2;

// ---- the Cockpit's own reads -------------------------------------------------------------------------

/** How old a Cockpit figure may be (Owl Council 4, K33 (a)): Cockpit, Approvals and Team share one judging this long. */
export const FIGURES_SHARED_SECONDS = 30;
/** The line of the hauliers reads every haulier and its screening: shared this long, as the Hauliers tab is read. */
export const HAULIER_FIGURES_SHARED_SECONDS = 300;
/** An insurance or licence ending within so many days is counted on the hauliers line, as the Hauliers list does. */
export const EXPIRING_DAYS = 30;

// ---- Approvals ---------------------------------------------------------------------------------------

/** How long an answer stays on the page and in the bell of the one it is for, as Sales' Company approval. */
export const ANSWERED_SHOWN_DAYS = 30;
/** An invoice is asked about once this many working days passed since it came in, and is urgent when due within so many. */
export const INVOICE_WAITS_WORKING_DAYS = 2;
export const INVOICE_DUE_WORKING_DAYS = 3;
/** A buy price that starts within so many working days is asked about; one whose day has passed is urgent. */
export const PRICE_STARTS_WORKING_DAYS = 5;
/** Absorbing a cost, or paying a haulier extra, above this takes a second manager (Owl Council 4, K21). */
export const SECOND_MANAGER_ABOVE_CZK = 2_000;

// ---- Team --------------------------------------------------------------------------------------------

/** Nobody of ours changed it for this many working days, as Shipments counts a road job (its cockpitThresholds). */
export const NOT_TOUCHED_WORKING_DAYS = 5;

// ---- Money -------------------------------------------------------------------------------------------

/** An approved invoice is asked about this many days before it is due; past its due date it is urgent. */
export const DUE_SOON_DAYS = 7;
/** What a haulier owes back is asked about after this many days; at once, as urgent, when its invoice is paid already. */
export const CREDIT_OWED_DAYS = 14;
/** A price changed after the order went out stays on the page for so many days. */
export const REPRICED_SHOWN_DAYS = 7;
/** Settled invoices approved longer ago than this are not looked at for a credit still owed. */
export const SETTLED_DAYS = 365;
/** An approved document should be in Pohoda within so many working days. */
export const POHODA_WORKING_DAYS = 2;
/** An internal month is closed by this working day of the next one (D22). */
export const MONTH_CLOSE_WORKING_DAY = 3;
/** The month end is the last and the first so many working days of a month. */
export const MONTH_END_WORKING_DAYS = 3;

/** How long before something of a haulier ends its own page warns, and how old its VAT register check may be (lib/haulierRules). */
export const HAULIER_WARN_DAYS = 30;

// ---- Hauliers and prices -----------------------------------------------------------------------------

/** What ends (insurance, licence, a buy list) is asked about 30 days before (D28), and is urgent from this many. */
export const ENDS_URGENT_DAYS = 7;
export const ENDS_SOON_DAYS = 30;
/** An insurance or licence that ended stays this long for a haulier with nothing open: later it is one we stopped using. */
export const ENDED_SHOWN_DAYS = 30;
/** The next month's fuel index is asked for this many working days before it starts. */
export const FUEL_WORKING_DAYS = 5;
/** A lane no haulier prices: this many bookings and quotes in so many days. */
export const GAP_TIMES = 3;
export const GAP_DAYS = 7;
/** The scorecard is read for this many days, and marks are fixed; a percentage of fewer than three says nothing. */
export const SCORE_DAYS = 30;
export const SCORE = { accepted: 80, onTime: 90, letDown: 2, least: 3 };

/** What went to one haulier is read for this many days; above this share of it we depend on it (Owl Council 4, K32). */
export const SPEND_DAYS = 90;
export const DEPENDENCE_PERCENT = 40;
/** A lane is driven by one haulier only when all of at least this many deliveries were its. */
export const LANE_LEAST = 3;

// ---- the audit line and the job updates --------------------------------------------------------------

export const AUDIT_DAYS = 7;
/**
 * A pending update to the job older than this many minutes is reported as a warning and as needing attention
 * (the worklist's "in work" read counts it too, Test Council S9-05).
 */
export const STALE_PENDING_MINUTES = 10;

const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** The numbers the pages' hints say, by the name the hint gives them (apps/web trucking/managers/_lib/limits). */
export const managersLimits = (): TruckingManagersLimits => ({
  dayBeforeFrom: URGENT_DAY_BEFORE_FROM,
  noShowMinutes: NO_SHOW_AFTER_PICKUP_TIME_MINUTES,
  deliveryUnstampedFrom: clock(DELIVERY_UNSTAMPED_FROM),
  slotUrgentMinutes: SLOT_MISSED_URGENT_MINUTES,
  customerUntoldUrgentDays: CUSTOMER_UNTOLD_URGENT_WORKING_DAYS,
  podMissingDays: POD_MISSING_WORKING_DAYS,
  podMissingUrgentDays: POD_MISSING_URGENT_WORKING_DAYS,
  podCheckDays: POD_CHECK_ATTENTION_WORKING_DAYS,
  podCheckUrgentDays: POD_CHECK_URGENT_WORKING_DAYS,
  exceptionUrgentDays: EXCEPTION_URGENT_WORKING_DAYS,
  soonDays: SOON_WORKING_DAYS,
  expiringDays: EXPIRING_DAYS,
  answeredDays: ANSWERED_SHOWN_DAYS,
  invoiceWaitsDays: INVOICE_WAITS_WORKING_DAYS,
  invoiceDueDays: INVOICE_DUE_WORKING_DAYS,
  notTouchedDays: NOT_TOUCHED_WORKING_DAYS,
  highLoadFactor: HIGH_LOAD_FACTOR,
  awaySoonDays: AWAY_SOON_WORKING_DAYS,
  dueSoonDays: DUE_SOON_DAYS,
  creditOwedDays: CREDIT_OWED_DAYS,
  repricedDays: REPRICED_SHOWN_DAYS,
  exceptionChargedDays: EXCEPTION_ATTENTION_WORKING_DAYS,
  pohodaDays: POHODA_WORKING_DAYS,
  monthCloseDay: MONTH_CLOSE_WORKING_DAY,
  monthEndDays: MONTH_END_WORKING_DAYS,
  endsUrgentDays: ENDS_URGENT_DAYS,
  endsSoonDays: ENDS_SOON_DAYS,
  vatCheckDays: HAULIER_WARN_DAYS,
  fuelDays: FUEL_WORKING_DAYS,
  gapTimes: GAP_TIMES,
  gapDays: GAP_DAYS,
  scoreDays: SCORE_DAYS,
  scoreAccepted: SCORE.accepted,
  scoreOnTime: SCORE.onTime,
  scoreLetDown: SCORE.letDown,
  scoreLeast: SCORE.least,
  spendDays: SPEND_DAYS,
  dependencePercent: DEPENDENCE_PERCENT,
  laneLeast: LANE_LEAST,
});
