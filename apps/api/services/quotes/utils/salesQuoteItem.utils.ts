import { businessDay } from "../../../lib/businessDate";
import { seaPortText } from "../../../lib/geo/carrierPorts";
import { canApproveMargin, ownerChangeRight, quoteDeletePermission, quoteEditRefusal, type OwnerChangeRight } from "../../../lib/salesPolicy";
import { freightModeGateMessage, marginGateMessage, roadMargin, type MarginContext } from "../lib/roadMargin";
import { containerGateMessage } from "./containerGate.utils";
import { lclMinimumGateMessage } from "./lclMinimum.utils";
import { pricedCargoGateMessage } from "./pricedCargo.utils";
import { fclProfitGateMessage } from "./fclProfit.utils";
import { inquiryGateMessage } from "./warehouseInquiry.utils";
import { deletedTermsGateMessage, shippingTermsGateMessage } from "./shippingTerms.utils";
import { tariffDirectionGateMessage, tariffRecheckGateMessage, tariffUpdateGateMessage } from "./tariffDirection.utils";
import { customerGate, linkedCustomerIds, linkedSupplierIds, supplierGate, type LinkedSupplierState } from "./supplierApproval.utils";
import type { RoadMargin, SalesQuoteItem } from "../interfaces/interfaces";
import type { SalesQuoteRecord } from "../schemas/quote.schema";
import { isPlainObject, isWonRevision } from "./quoteDocument.utils";
import { PRICING_CLOSED, allowedTransitions, effectiveStatus, isFollowUpDue, keepsGivenTerms, lastContact, stateOf, wasEverSent, type LifecycleState } from "./quoteLifecycle.utils";

const iso = (at: Date | null) => at?.toISOString() ?? null;

// Whether the quote's prices are open as it is shown: not sent or decided, or a Won quote's revision.
const pricesOpen = (row: SalesQuoteRecord, shown: string) => !PRICING_CLOSED.includes(shown) || isWonRevision(row.status, row.data);

/** The Customer Database could not be asked where a quote's customer and suppliers stand. */
export const STATES_UNAVAILABLE = "unavailable" as const;
/** What the user is told then: the list, the quote and a refused change of status alike. */
export const STATES_UNAVAILABLE_MESSAGE = "Where the customer and the suppliers stand in the Customer Database could not be read — try again in a moment";

/**
 * Where the companies a quote is linked to stand (its customer, its buying lines' suppliers), by id;
 * STATES_UNAVAILABLE when the Customer Database did not answer. Left out when it was not asked.
 */
export type LinkedStates = ReadonlyMap<string, LinkedSupplierState> | typeof STATES_UNAVAILABLE;

/** Sales Settings could not be asked which Shipping terms templates there are: the transition and sendBlocked alike. */
export const TEMPLATES_UNAVAILABLE_MESSAGE = "Whether the quote's Shipping terms template is still in Sales Settings could not be read — try again in a moment";

/**
 * The names of the company's Shipping terms templates; STATES_UNAVAILABLE when Sales Settings did not
 * answer. Left out when it was not asked.
 */
export type TemplateNames = readonly string[] | typeof STATES_UNAVAILABLE;

/** Whether the quote's prices are open now, so the gates hold it (and where its customer stands is asked). */
export function holdsSending(row: SalesQuoteRecord, now: Date): boolean {
  const state = stateOf(row);
  return pricesOpen(row, effectiveStatus(state.status, state.validUntil, businessDay(now)));
}

/**
 * Why the quote cannot go out now - or be Won without going out - or null. Only a quote whose
 * prices are open is held (a draft, ready to send, a revision, a Won quote's revision): one that
 * went out passed the gates when it was sent, and is not held again (Council Outlay 6). The gates
 * the transition holds it by, in its words and its order; `states` is where the companies the quotes
 * are linked to stand (customerGate), `templates` the Shipping terms templates there are, each left
 * out when it was not asked.
 */
function sendBlockedOf(
  row: SalesQuoteRecord,
  shown: string,
  margin: RoadMargin | null,
  margins?: MarginContext,
  states?: LinkedStates,
  templates?: TemplateNames,
): string | null {
  if (!pricesOpen(row, shown)) return null;
  const mode = freightModeGateMessage(row.data);
  if (mode) return mode;
  const profit = fclProfitGateMessage(row.data, margins);
  if (profit) return profit;
  const terms = shippingTermsGateMessage(row.data);
  if (terms) return terms;
  // Not a Won quote's revision: its cargo and its terms were won with it, and new prices are not held for it.
  const wonRevision = isWonRevision(row.status, row.data);
  // A template deleted since it was chosen; not known, it holds the quote too.
  if (templates && !wonRevision) {
    const deleted = templates === STATES_UNAVAILABLE ? TEMPLATES_UNAVAILABLE_MESSAGE : deletedTermsGateMessage(row.data, templates);
    if (deleted) return deleted;
  }
  const container = wonRevision ? null : containerGateMessage(row.data);
  if (container) return container;
  // Nor are its prices, won as they are.
  const minimum = wonRevision ? null : lclMinimumGateMessage(row.data);
  if (minimum) return minimum;
  // Nor priced for a cargo changed since by a document read (DR30-2215): Create shipment trusts this.
  const cargo = wonRevision ? null : pricedCargoGateMessage(row.data);
  if (cargo) return cargo;
  const direction = tariffDirectionGateMessage(row.data);
  if (direction) return direction;
  const tariffUpdate = tariffUpdateGateMessage(row.data);
  if (tariffUpdate) return tariffUpdate;
  const tariffRecheck = tariffRecheckGateMessage(row.data);
  if (tariffRecheck) return tariffRecheck;
  // Where the customer and the suppliers stand: what the transition (and Create shipment, which
  // trusts sendBlocked) holds a quote by. Not known, it holds it too - never let through unasked.
  if (states) {
    const linked = linkedCustomerIds(row.data).length + linkedSupplierIds(row.data).length > 0;
    if (states === STATES_UNAVAILABLE) {
      if (linked) return STATES_UNAVAILABLE_MESSAGE;
    } else {
      const customer = customerGate(row.data, states);
      if (customer.message) return customer.message;
      const supplier = supplierGate(row.data, states);
      if (supplier.message) return supplier.message;
      if (customer.unknown || supplier.unknown) return STATES_UNAVAILABLE_MESSAGE;
    }
  }
  return margin?.needsApproval ? marginGateMessage(margin) : inquiryGateMessage(row.data, "ready_to_send");
}

// The road margin with the manager who approved it shown by e-mail as the users have it now (an
// older approval recorded a display name); somebody no longer among the users keeps what was recorded.
function shownMargin(margin: RoadMargin | null, userEmails: Map<string, string>): RoadMargin | null {
  if (!margin?.approval) return margin;
  const byName = userEmails.get(margin.approval.byUserId) || margin.approval.byName;
  return { ...margin, approval: { ...margin.approval, byName } };
}

// How far the user may change the owner, and why not when they may not: the user's right
// (salesPolicy) - but a salesperson hands their own quote over only until it is closed (applyOwner).
function ownerPermission(
  actor: { userID: string; role: string },
  state: LifecycleState,
  data: unknown,
): { canChangeOwner: OwnerChangeRight; ownerChangeBlockedReason?: string } {
  const right = ownerChangeRight(actor, state);
  if (right === "own" && keepsGivenTerms(state.status, isWonRevision(state.status, data))) {
    return { canChangeOwner: "none", ownerChangeBlockedReason: "Only a manager can change Quoted by on a closed quote" };
  }
  return right === "none" ? { canChangeOwner: right, ownerChangeBlockedReason: "Only a manager can reassign this quote" } : { canChangeOwner: right };
}

// Whether the user may change the quote, and why not (salesPolicy): the actions refuse it in these words.
function editPermission(actor: { userID: string; role: string }, state: LifecycleState, ownerName: string): { canEdit: boolean; editBlockedReason?: string } {
  const refusal = quoteEditRefusal(actor, { ownerUserId: state.ownerUserId, ownerName });
  return refusal === null ? { canEdit: true } : { canEdit: false, editBlockedReason: refusal };
}

/**
 * The quote's document as it is shown: on a sea quote, a POL or POD stored with a carrier code
 * before the pickers named it as its port ("Shanghai Hongqiao International Apt (CNSHA)") reads
 * "Shanghai (CNSHA)", in the editor, the lists and the customer's document (mock council S4-1).
 * Only on the way out: the stored row is not changed by it. Any other document is returned as it is.
 */
export function shownDocument(data: unknown): unknown {
  if (!isPlainObject(data)) return data;
  const mode = typeof data.serviceType === "string" ? data.serviceType : "";
  const port = (value: unknown) => (typeof value === "string" ? seaPortText(value, mode) : value);
  const pol = port(data.pol);
  const pod = port(data.pod);
  return pol === data.pol && pod === data.pod ? data : { ...data, pol, pod };
}

/**
 * THE ONE MAPPER from a stored sales quote to what the API hands out. Everything that depends on
 * the moment or on who asks is worked out here, from the rules: whether the quote counts as
 * expired, what it may be set to, whether a follow-up is due, its road margin, and what this user
 * may do with it. `userEmails` are the e-mails of the company's users by id - a person is shown
 * by e-mail; `margins` is what a road margin is judged with - left out when the rule applies to
 * none of the quotes read; `states` where the companies the quotes are linked to stand (LinkedStates);
 * `replaces` the live Replaced quote this one is the revision of, when that was looked up (a
 * Draft's, for the delete - quoteDeletePermission); `followedBy` the first live quote that follows
 * on from this one (a variant or a revision), when that was looked up - for the delete too;
 * `templates` the names of the Shipping terms templates there are (TemplateNames), when they were asked.
 */
export function toItem(
  row: SalesQuoteRecord,
  userEmails: Map<string, string>,
  actor: { userID: string; role: string },
  now: Date,
  margins?: MarginContext,
  states?: LinkedStates,
  replaces?: string | null,
  followedBy?: string | null,
  templates?: TemplateNames,
): SalesQuoteItem {
  const state = stateOf(row);
  const today = businessDay(now);
  const margin = margins ? roadMargin(row.data, margins) : null;
  const everSent = wasEverSent(state, isPlainObject(row.data) ? row.data.timeline : undefined);
  const shown = effectiveStatus(state.status, state.validUntil, today);
  // The owner user's e-mail as the users have it now; a label nobody is linked to shows as it is.
  const ownerName = (state.ownerUserId && userEmails.get(state.ownerUserId)) || state.ownerLabel;
  const deletion = quoteDeletePermission(actor, { ...state, status: shown, everSent, replaces, followedBy });
  return {
    id: row.id,
    quoteNumber: row.quoteNumber,
    data: shownDocument(row.data),
    terms: row.terms,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    dataVersion: row.dataVersion,
    status: state.status,
    effectiveStatus: shown,
    allowedTransitions: allowedTransitions(state, today),
    substatus: state.substatus,
    lostReason: state.lostReason,
    lostComment: state.lostComment,
    customerId: row.customerId,
    sentAt: iso(state.sentAt),
    firstSentAt: iso(state.firstSentAt),
    decidedAt: iso(state.decidedAt),
    validUntil: state.validUntil,
    lastContactAt: iso(lastContact(state)),
    followUpDue: isFollowUpDue(state, now, today),
    ownerUserId: state.ownerUserId,
    ownerName,
    ownerLabel: state.ownerLabel,
    shipmentId: state.shipmentId,
    shipmentJobNumber: state.shipmentJobNumber,
    roadMargin: margin ? shownMargin(margin, userEmails) : null,
    sendBlocked: sendBlockedOf(row, shown, margin, margins, states, templates),
    permissions: {
      ...editPermission(actor, state, ownerName),
      ...ownerPermission(actor, state, row.data),
      canDelete: deletion.allowed,
      ...(deletion.allowed ? {} : { deleteBlockedReason: deletion.reason, deleteBlockedBy: deletion.blockedBy }),
      canApproveMargin: canApproveMargin(actor.role),
    },
  };
}
