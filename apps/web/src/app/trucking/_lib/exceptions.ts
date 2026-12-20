import type { DeliveryException, ExceptionCause, ExceptionClaimAgainst, ExceptionDecision, ExceptionKind, FailedReason, NoShowChoice } from "@/hooks/useTruckingControl";
import type { ConsignmentListItem } from "@/hooks/useTruckingConsignments";
import type { ActionState, StatusChip } from "./consignments";

// Delivery exceptions: what went wrong at delivery, who bears it and whether it is settled.
// Tested in exceptions.test.ts.

export const EXCEPTION_KIND_LABELS: Record<ExceptionKind, string> = {
  FAILED_DELIVERY: "Failed delivery",
  DAMAGE: "Damage",
  SHORTAGE: "Shortage",
  OVERAGE: "Overage",
  WAITING_TIME: "Waiting time",
  REDELIVERY: "Redelivery",
  NO_SHOW: "Haulier did not come",
  OTHER: "Other",
};

export const FAILED_REASON_LABELS: Record<FailedReason, string> = {
  CLOSED: "Closed",
  ABSENT: "Nobody there",
  REFUSED: "Refused",
  WRONG_ADDRESS: "Wrong address",
  REFUSED_DAMAGED: "Refused — damaged",
  NO_AVIZACE: "No delivery notice",
  OTHER: "Other",
};

export const CAUSE_LABELS: Record<ExceptionCause, string> = {
  CUSTOMER: "Customer",
  HAULIER: "Haulier",
  US: "Us",
  UNKNOWN: "Unknown",
};

export const DECISION_LABELS: Record<ExceptionDecision, string> = {
  CHARGE_CUSTOMER: "Charge the customer",
  CLAIM_HAULIER: "Claim from the haulier",
  ABSORB: "We absorb it",
  PENDING: "Not decided",
};

/** Kinds that count pieces; waiting time counts minutes. */
export const PIECE_KINDS: readonly ExceptionKind[] = ["DAMAGE", "SHORTAGE", "OVERAGE"];

/** Open: not decided yet, or decided and not closed. An open exception keeps its consignment from Ready to bill. */
export const isExceptionOpen = (e: Pick<DeliveryException, "decision" | "closedAt">) => e.decision === "PENDING" || !e.closedAt;

/** What an open exception does to its consignment's billing: one raised once the job is in Billing takes nothing back. */
export const openExceptionText = (status: ConsignmentListItem["status"]): string =>
  status === "READY_TO_BILL"
    ? "The consignment is Ready to bill already and stays so: decide and close the exception before the job is invoiced."
    : "Until it is decided and closed, an exception keeps the consignment from Ready to bill.";

export function exceptionChip(e: Pick<DeliveryException, "decision" | "closedAt" | "proposal">): StatusChip {
  if (e.proposal) return { label: "Waits for a second manager", tone: "a", hint: "Decided by one manager; nothing is booked until another one confirms it" };
  if (e.closedAt) return { label: "Closed", tone: "g", hint: "Decided and closed" };
  if (e.decision === "PENDING") return { label: "Open", tone: "r", hint: "Waiting for a decision — a consignment not Ready to bill yet waits for it" };
  return { label: "Decided", tone: "a", hint: "Decided; close it when it is settled — a consignment not Ready to bill yet waits for that" };
}

const yes: ActionState = { allowed: true, reason: "" };
const no = (reason: string): ActionState => ({ allowed: false, reason });

/** The decisions a user may choose: a manager any; anyone else only to absorb it at no cost. */
export const decisionChoices = (manager: boolean): Exclude<ExceptionDecision, "PENDING">[] => (manager ? ["CHARGE_CUSTOMER", "CLAIM_HAULIER", "ABSORB"] : ["ABSORB"]);

/**
 * Why a plain user cannot decide this exception at all, or null: one that carries an amount is a manager's to decide
 * (charge it, claim it or absorb a cost above 0), as the server holds - the dialog says so up front and offers no
 * decision, instead of a Save the server refuses.
 */
export function decideManagerOnly(manager: boolean, amount: number | null): string | null {
  return !manager && (amount ?? 0) > 0 ? "Only a manager can decide an exception with an amount: ask a manager to decide it" : null;
}

/** Whether this decision may be saved by this user (the server holds the same rules). */
export function decisionState(decision: ExceptionDecision, amount: number | null, manager: boolean, reason: string): ActionState {
  if (decision === "PENDING") return no("Choose a decision");
  const cost = amount ?? 0;
  if (cost < 0) return no("The amount cannot be negative");
  if ((decision === "CHARGE_CUSTOMER" || decision === "CLAIM_HAULIER") && cost <= 0) return no("Enter the amount");
  if (!manager && (decision !== "ABSORB" || cost > 0)) return no("Only a manager can charge the customer, claim from the haulier or absorb a cost above 0");
  if (reason.trim().length < 3) return no("Give the reason");
  return yes;
}

/**
 * What the Decide dialog says under "Claim from the haulier" (Test Council S9-01): whom the claim goes against - a
 * no-show's own haulier, never the replacement - or why it cannot be raised in Trucking. The exception carries it while
 * it waits for its decision; null once decided, when the server takes no other decision.
 */
export function claimAgainstState(claim: ExceptionClaimAgainst | null): { text: string; allowed: boolean } {
  if (!claim) return { text: "Already decided", allowed: false };
  if (claim.refusal || !claim.target) return { text: claim.refusal ?? "Nothing to claim against", allowed: false };
  const { haulierName, ref, currency } = claim.target;
  const where = `${ref.charAt(0).toLowerCase()}${ref.slice(1)}`;
  return { text: `Claim from ${haulierName || "the haulier"} (${where})${currency ? `, in ${currency}` : ""}.`, allowed: true };
}

/**
 * What the New exception dialog says for "Haulier did not come" (Test Council S9-04): which haulier the record will
 * name - the one on order, or one taken off before - or why none can be recorded. With two to choose from the
 * dispatcher picks (`chosen`); it is never guessed. `choice`: carried on the consignment as read.
 */
export function noShowState(choice: NoShowChoice, chosen: string | null): { text: string; allowed: boolean; tripId: string | null; pick: boolean } {
  if (choice.refusal || !choice.trips.length) return { text: choice.refusal ?? "No haulier was ordered to come", allowed: false, tripId: null, pick: false };
  const one = choice.trips.length === 1 ? choice.trips[0]! : (choice.trips.find((t) => t.tripId === chosen) ?? null);
  if (!one) return { text: "Two hauliers were ordered for this consignment: choose the one that did not come", allowed: false, tripId: null, pick: true };
  return { text: `Recorded against ${noShowTripLabel(one)} — it counts on its scorecard.`, allowed: true, tripId: one.tripId, pick: choice.trips.length > 1 };
}

/** "Bravo Trans (LCZ2026000001, taken off)" */
export const noShowTripLabel = (t: NoShowChoice["trips"][number]): string => `${t.haulierName || "the haulier"} (${t.ref}${t.live ? "" : ", taken off"})`;

/**
 * The tick on Cancel trip / Swap haulier (Test Council S9-04): offered once the order went out, and only with
 * "The haulier let us down" - it records the no-show on the trip being taken off, never on its replacement.
 */
export const NO_SHOW_ON_SWAP = {
  label: "The haulier did not come",
  hint: "Records “Haulier did not come” on this trip with the reason below — it counts on this haulier's scorecard, never on the one that replaces it.",
};

/** Whether an exception can be decided now: only once - the server refuses a second decision (a haulier's extra keeps its own Change…). */
export function decideState(e: Pick<DeliveryException, "decision" | "closedAt">): ActionState {
  if (e.closedAt) return no("Already closed");
  if (e.decision !== "PENDING") return no("Already decided — close it, or record a new exception");
  return yes;
}

/**
 * What the dialogs say before one manager saves a cost to absorb or a haulier's extra above the limit, or null. The limit
 * is the server's for this reader (ConsignmentDetail.secondManagerAboveCzk): null when their decision is booked at once
 * (a superadmin). Any EUR amount is said: the server turns it into CZK at the day's rate.
 */
export function secondManagerNote(amounts: readonly { amount: number | null; currency: string }[], aboveCzk: number | null): string | null {
  if (aboveCzk === null) return null;
  return amounts.some((x) => (x.amount ?? 0) > 0 && (x.currency !== "CZK" || x.amount! > aboveCzk))
    ? `A cost we absorb or an extra for the haulier above ${aboveCzk.toLocaleString("en-GB")} CZK waits for a second manager: nothing is booked until then.`
    : null;
}

/** Whether this user may confirm what one manager decided (the server holds the same rule). */
export function confirmState(proposal: { byUserId: string }, user: { id: string; role: string } | null, manager: boolean): ActionState {
  if (!manager) return no("Only a manager confirms it");
  return user && user.role !== "superadmin" && user.id === proposal.byUserId ? no("You decided it yourself: another manager confirms it") : yes;
}

/** Whether an exception can be closed now: decided and not closed yet. */
export function closeState(e: Pick<DeliveryException, "decision" | "closedAt" | "proposal">): ActionState {
  if (e.closedAt) return no("Already closed");
  if (e.proposal) return no("A second manager confirms the decision first");
  if (e.decision === "PENDING") return no("Decide it first");
  return yes;
}

export interface ExceptionDraft {
  kind: ExceptionKind;
  failedReason: FailedReason | null;
  description: string;
  pieces: number | null;
  waitingMinutes: number | null;
}

/** Why a new exception cannot be saved, one line per problem. */
export function exceptionDraftProblems(d: ExceptionDraft): string[] {
  const out: string[] = [];
  if (d.kind === "FAILED_DELIVERY" && !d.failedReason) out.push("Say why the delivery failed");
  if (d.kind === "WAITING_TIME" && !(d.waitingMinutes && d.waitingMinutes > 0)) out.push("Enter the minutes waited");
  if (PIECE_KINDS.includes(d.kind) && !(d.pieces && d.pieces > 0)) out.push("Enter the colli");
  if (d.description.trim().length < 3) out.push("Describe what happened");
  return out;
}

export const WAITING_BLOCK_MINUTES = 15;

/** Waiting time is charged per started 15 minutes beyond the free time: how many blocks. */
export function chargeableWaitingBlocks(waitingMinutes: number | null, freeMinutes: number): number {
  const over = (waitingMinutes ?? 0) - freeMinutes;
  return over > 0 ? Math.ceil(over / WAITING_BLOCK_MINUTES) : 0;
}

/** "45 min waited, 30 free → 1 × 15 min charged" for the create dialog. */
export function waitingText(waitingMinutes: number | null, freeMinutes: number): string {
  const blocks = chargeableWaitingBlocks(waitingMinutes, freeMinutes);
  if (!waitingMinutes) return `Free time ${freeMinutes} min`;
  if (!blocks) return `${waitingMinutes} min waited, within the ${freeMinutes} min free time — nothing to charge`;
  return `${waitingMinutes} min waited, ${freeMinutes} free → ${blocks} × ${WAITING_BLOCK_MINUTES} min chargeable`;
}

/** The exceptions a manager may pay the haulier extra for (Owl Council 3, R8). */
export const EXTRA_KINDS: readonly string[] = ["WAITING_TIME", "REDELIVERY", "FAILED_DELIVERY", "OTHER"];

/** Whether the decision dialog offers "pay the haulier extra": a manager, a kind it fits, the consignment's full truck on a priced trip. */
export function offersHaulierExtra(kind: string, manager: boolean, trip: { kind: string; status: string; buy: { currency: string } | null } | null): boolean {
  return manager && EXTRA_KINDS.includes(kind) && !!trip && trip.kind === "FTL" && trip.status !== "CANCELLED" && !!trip.buy;
}

/** Why a correction of the haulier's extra cannot be saved yet, or null (Test Council S11-06); 0 or empty takes the extra back. `waits`: a raise waits for a second manager - the amount as it is takes that back. */
export function extraChangeProblem(now: number, next: number | null, reason: string, waits = false): string | null {
  const amount = next ?? 0;
  if (amount < 0) return "The haulier's extra cannot be negative";
  if (!waits && Math.round(amount * 100) === Math.round(now * 100)) return "Type the amount the extra should be (0 takes it back)";
  if (reason.trim().length < 3) return "Give a reason for the change";
  return null;
}

/** What stops paying the haulier extra with this decision, or null. */
export function haulierExtraProblem(decision: ExceptionDecision, extra: number | null): string | null {
  if (extra === null || extra === 0) return null;
  if (extra < 0) return "The haulier's extra cannot be negative";
  if (decision === "CLAIM_HAULIER") return "A claim against the haulier and paying it extra do not go together";
  return null;
}
