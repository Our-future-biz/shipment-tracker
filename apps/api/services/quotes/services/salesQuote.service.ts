import { randomUUID } from "node:crypto";
import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { customers, fx, loadingPlanner, sales, shipments, tariffs, trucking } from "~encore/clients";
import { businessDay, isRealYmd } from "../../../lib/businessDate";
import type { PaginatedResponse } from "../../../lib/db/interface";
import type { Actor } from "../../../lib/rbac";
import { canApproveMargin, canDecideQuoteInquiry, canManageSales, canSetOwner, quoteDeletePermission } from "../../../lib/salesPolicy";
import { baseReference, formatReference, nextRevision, nextSequence, nextVariant, quoteThreadOf, revisionRoot, salesPrefix, salesReferenceFor } from "../../../lib/salesReference";
import { isUniqueViolation } from "../../../lib/db/errors";
import { quoteRenameRepository } from "../repositories/quoteRename.repository";
import { deliverQuoteEvents } from "./quoteEvents.service";
import { isUuid } from "../../../lib/uuid";
import type { RateLevelResult, ServiceLevelCode } from "../../trucking/interfaces/interfaces";
import type {
  CustomerOpenQuote,
  CustomerQuoteFacts,
  QuoteMarginApproval,
  QuoteNextSailings,
  QuoteRoadInput,
  QuoteShipmentsItem,
  QuoteShipmentsResult,
  SalesQuoteItem,
  QuoteWarehouseInquiry,
  QuoteWarehouseInquiryItem,
  SearchQuotesResponse,
} from "../interfaces/interfaces";
import { quoteAttachmentRepository } from "../repositories/quoteAttachment.repository";
import { quoteCommentRepository } from "../repositories/quoteComment.repository";
import { salesQuoteRepository, type NewSalesQuote, type SalesQuoteFilter, type SalesQuotePage } from "../repositories/salesQuote.repository";
import type { SalesQuoteRecord } from "../schemas/quote.schema";
import { approvedRates, isTariffCheckable, keepNotedValidTo, keepToldUnchecked, tariffRefsOf, withCurrentValidTo } from "../lib/tariffOvernight";
import { quoteStatusLabel } from "../../../lib/quoteStatusLabel";
import { carryKeys, changesDocument, closedCarryKeys, costLinesProblem, isPlainObject, isWonRevision, newDocument } from "../utils/quoteDocument.utils";
import { customerIdOf, linkForSave, refreshCopies, withRefresh, withSupplierNames } from "../utils/customerLinks.utils";
import { tryCustomerRefs } from "../lib/customerRefs";
import { linkedSupplierIds, supplierGate, type LinkedSupplierState, customerGate, linkedCustomerIds } from "../utils/supplierApproval.utils";
import { fclProfitGateMessage } from "../utils/fclProfit.utils";
import { containerGateMessage } from "../utils/containerGate.utils";
import { quotedGateMessage } from "../utils/quotedGate.utils";
import { lclMinimumGateMessage } from "../utils/lclMinimum.utils";
import { pricedCargoGateMessage } from "../utils/pricedCargo.utils";
import { deletedTermsGateMessage, shippingTermsGateMessage } from "../utils/shippingTerms.utils";
import { keepWaitingTariffUpdates, tariffDirectionGateMessage, tariffRecheckGateMessage, tariffUpdateGateMessage, withoutRoadUpdates } from "../utils/tariffDirection.utils";
import { columnFiltersOf } from "../utils/quoteColumnFilters.utils";
import { approvedPricing, inquiryAskProblem, inquiryGateMessage, MAX_INQUIRY_NOTE, MAX_INQUIRY_PIECES, MAX_PRICE_PER_PIECE, MIN_REJECT_REASON, readInquiry } from "../utils/warehouseInquiry.utils";
import { staleCargo, withoutStaleCargo } from "../utils/staleCargo.utils";
import { fxWriteFor, mayStampFx, needsTodaysFx, type StoredFx } from "../lib/quoteFx";
import { approvalBasisOf, formatMargin, freightModeGateMessage, guardrailModeOf, marginGateMessage, roadMargin, type MarginContext } from "../lib/roadMargin";
import { marginsFor } from "./marginRates";
import { marginInquiryService } from "./marginInquiry.service";
import { checkQuote } from "./tariffOvernight.service";
import { quoteInquiryRepository, type WarehouseInquiryWithQuote } from "../repositories/quoteInquiry.repository";
import type { NewQuoteInquiryRecord } from "../schemas/quoteInquiry.schema";
import { choosePricing, pricedComment, rateRequestOf, replaceTruckingLines, roadPricingOf, truckingLines } from "../lib/roadPricing";
import {
  LifecycleError,
  OPEN,
  PRICING_CLOSED,
  isShownStatus,
  applyFollowUp,
  applyRevision,
  applyOwner,
  applyShipmentLinks,
  applyTransition,
  applyValidity,
  columnsOf,
  deletionEntry,
  effectiveStatus,
  expectStatus,
  followUpDueBefore,
  mirrorOf,
  newQuote,
  pricingEntry,
  revisionOf,
  stateOf,
  wasEverSent,
  type LifecycleContext,
  type StatusChange,
} from "../utils/quoteLifecycle.utils";
import { isJobNumberWord, searchTokens, unescapeLike } from "../utils/quoteSearch.utils";
import { holdsSending, shownDocument, STATES_UNAVAILABLE, STATES_UNAVAILABLE_MESSAGE, TEMPLATES_UNAVAILABLE_MESSAGE, toItem, type LinkedStates, type TemplateNames } from "../utils/salesQuoteItem.utils";
import { ownerBackfillService } from "./ownerBackfill.service";
import { companyUsers } from "../../../lib/companyUsers";
import { WAREHOUSE_ROLE } from "../../../lib/warehouseRole";
import { ownerOf, requireEdit } from "../lib/quoteEdit";
import { companyPeople, peopleOf, withCaller, type People } from "../lib/people";
import { coLoadingServiceOf, nextSailingsAnswer, nextSailingsUnavailable } from "../lib/nextSailings";

/** A change of status as the API takes it: the choice, and what the user's screen showed when it was made. */
export interface TransitionRequest extends StatusChange {
  /** The status the user saw - the one shown, so "expired" for a quote whose validity has passed. */
  expectedStatus?: string;
  /** The version of the document the user saw. */
  expectedDataVersion?: number;
}

/**
 * A list of sales quotes as the API takes it: which part, in which order, and the filters as the
 * query string carries them. A filter that is left out or empty does not narrow the list.
 */
export interface SalesQuoteListRequest {
  limit?: number;
  offset?: number;
  /** The id of the last quote already loaded (the nil id to begin with): the next rows in the order of their ids. Offset and sort then do not apply. */
  afterId?: string;
  /** A sort the list knows (SalesQuotePage); anything else sorts by creation. */
  sortBy?: string;
  sortDirection?: "asc" | "desc";
  search?: string;
  /** Statuses as shown, separated by commas. */
  statuses?: string;
  serviceType?: string;
  direction?: string;
  createdFrom?: string;
  createdTo?: string;
  decidedFrom?: string;
  decidedTo?: string;
  validFrom?: string;
  validTo?: string;
  /** "me", "none" (no owner user) or the id of a user. */
  owner?: string;
  customerId?: string;
  followUp?: "due";
  /** Any reference of a family: its base quote and all variants. */
  familyOf?: string;
  /** true: only quotes a shipment names; false: only quotes none does. */
  hasShipment?: boolean;
  /** "Filter by column": a JSON list of { key, value } (quoteColumnFilters.utils). */
  columnFilters?: string;
}

/** A pricing of a quote from the trucking tariffs as the API takes it. */
export interface RoadPriceRequest {
  road: QuoteRoadInput;
  serviceLevel: ServiceLevelCode;
  /** The haulier to buy from; null = the engine's first candidate (preferred, then cheapest). */
  haulierCustomerId: string | null;
  expectedDataVersion: number;
}

const DEFAULT_LIMIT = 50;
// The statuses a quote is sent with, and Won: a margin below the floor must be approved before them.
const MARGIN_GATED_STATUSES: readonly string[] = ["ready_to_send", "quoted", "won"];
/**
 * Whether moving a quote from `shown` to `to` must pass the margin and warehouse gates: only from a
 * status its prices are open in (a draft, ready to send, a revision - one reopened as a draft too).
 * One made Won straight from them never passed the gate, so Won is gated too (Council Outlay 6
 * D11). From Quoted, Feedback or Expired it is not, nor is sending again: those passed it when they
 * were sent - or were sent before there were guardrails - and their prices are closed since.
 */
const isGatedMove = (shown: string, to: string) => MARGIN_GATED_STATUSES.includes(to) && !PRICING_CLOSED.includes(shown);
// A won or lost quote is decided: it is not priced again.
const DECIDED_STATUSES: readonly string[] = ["won", "lost"];
// Whether a quote's prices are closed: it went out or is decided (PRICING_CLOSED) - except the
// revision of a Won quote, which stays Won with its validity and prices open (isWonRevision).
const pricingClosed = (quote: SalesQuoteRecord): boolean => PRICING_CLOSED.includes(quote.status) && !isWonRevision(quote.status, quote.data);

/**
 * The quote's margin approval with the validity it is now given, when it recorded none (it was
 * approved on a quote with no validity yet); null when there is nothing to stamp. From then on a
 * later validity ends it, as it does any other (D10).
 */
function approvalWithValidity(data: unknown, validUntil: string | null): Record<string, unknown> | null {
  if (!validUntil || !isPlainObject(data) || !isPlainObject(data.marginApproval)) return null;
  const approval = data.marginApproval;
  if (!isPlainObject(approval.basis) || approval.basis.validUntil) return null;
  return { ...approval, basis: { ...approval.basis, validUntil } };
}
/**
 * The margin approval of a quote that went out, once it is handed over: what the customer was given stays
 * approved, so the approval names the new owner - null when there is none, or it had ended before. On a quote
 * whose prices are open another owner ends the approval (roadMargin approvalEnded).
 */
function approvalWithOwner(data: unknown, ownerLabel: string): Record<string, unknown> | null {
  if (!isPlainObject(data) || !isPlainObject(data.marginApproval)) return null;
  const approval = data.marginApproval;
  if (!isPlainObject(approval.basis) || approval.basis.salesOwner !== approvalBasisOf(data).salesOwner) return null;
  return { ...approval, basis: { ...approval.basis, salesOwner: ownerLabel } };
}
/** How long the bell keeps a warehouse answer after it was opened. */
const READ_ANSWER_KEEP_DAYS = 7;
/** How far back the warehouse's list shows answered inquiries. */
const INQUIRY_HISTORY_DAYS = 30;
/** Rows the warehouse's list and the bell read at most (an index serves them; none is cut silently below this). */
const INQUIRY_LIST_LIMIT = 1000;

export interface WarehouseInquiryRequest {
  pieces: number;
  grossWeightKg: number;
  note?: string;
}

export interface WarehouseInquiryDecision {
  inquiryId: string;
  approve: boolean;
  priceEurPerPiece?: number | null;
  comment?: string;
}

const docText = (data: Record<string, unknown>, key: string) => (typeof data[key] === "string" ? (data[key] as string).trim() : "");

/**
 * A stored inquiry with who asked and who answered shown by their e-mail as the users have it now
 * (older inquiries recorded display names); somebody no longer among the users keeps what was
 * recorded. `emails`: the users' e-mails by id.
 */
function shownInquiry(inquiry: QuoteWarehouseInquiry, emails: Map<string, string>): QuoteWarehouseInquiry {
  return {
    ...inquiry,
    requestedByName: emails.get(inquiry.requestedById) || inquiry.requestedByName,
    decidedByName: (inquiry.decidedById && emails.get(inquiry.decidedById)) || inquiry.decidedByName,
  };
}

/** A quote's inquiry with the quote facts the warehouse needs; null when it has none. `emails`: the users' e-mails by id. */
function inquiryItem(quote: SalesQuoteRecord, emails: Map<string, string>): QuoteWarehouseInquiryItem | null {
  const stored = readInquiry(quote.data);
  if (!stored) return null;
  const inquiry = shownInquiry(stored, emails);
  // Ports as a sea quote shows them (mock council S4-1).
  const shown = shownDocument(quote.data);
  const data = isPlainObject(shown) ? shown : {};
  return {
    quoteNumber: quote.quoteNumber,
    quoteStatus: quote.status,
    customerName: docText(data, "customerName"),
    serviceType: docText(data, "serviceType"),
    from: docText(data, "pol") || docText(data, "origin"),
    to: docText(data, "pod") || docText(data, "destination"),
    ownerName: (quote.ownerUserId ? emails.get(quote.ownerUserId) : undefined) || quote.ownerLabel || "",
    inquiry,
  };
}

// The row of the quote_inquiry table a warehouse question is kept as (Council Outlay 6, step 5): the
// lists and the bell read those rows, while the quote keeps the question it is held by.
function warehouseRow(quote: SalesQuoteRecord, i: QuoteWarehouseInquiry): NewQuoteInquiryRecord & { id: string } {
  const at = (iso: string | null) => (iso ? new Date(iso) : null);
  return {
    id: i.id,
    companyId: quote.companyId,
    quoteId: quote.id,
    quoteNumber: quote.quoteNumber,
    kind: "warehouse_heavy",
    status: i.status,
    requestedById: i.requestedById,
    requestedByName: i.requestedByName,
    requestedAt: at(i.requestedAt) ?? new Date(),
    note: i.note,
    details: { pieces: i.pieces, grossWeightKg: i.grossWeightKg, priceEurPerPiece: i.priceEurPerPiece },
    decision: i.status === "approved" ? "approve" : i.status === "rejected" ? "reject" : null,
    decidedById: i.decidedById,
    decidedByName: i.decidedByName ?? "",
    decidedAt: at(i.decidedAt),
    comment: i.comment,
    answerSeenAt: at(i.answerSeenAt),
  };
}

// A warehouse question as the lists show it, from its row and its quote; null when the quote is gone.
function warehouseItem(r: WarehouseInquiryWithQuote, emails: Map<string, string>): QuoteWarehouseInquiryItem | null {
  if (!r.quote) return null;
  const i = r.inquiry;
  const d = i.details ?? { pieces: 0, grossWeightKg: 0, priceEurPerPiece: null };
  // Names as the quote recorded them, for somebody no longer among the users.
  const held = readInquiry({ warehouseInquiry: r.quote.recorded });
  const recorded = held?.id === i.id ? held : null;
  return {
    quoteNumber: r.quote.quoteNumber,
    quoteStatus: r.quote.status ?? "",
    customerName: r.quote.customerName,
    serviceType: r.quote.serviceType,
    from: r.quote.from,
    to: r.quote.to,
    ownerName: (r.quote.ownerUserId ? emails.get(r.quote.ownerUserId) : undefined) || r.quote.ownerLabel || "",
    inquiry: {
      id: i.id,
      status: i.status === "approved" || i.status === "rejected" ? i.status : "pending",
      pieces: d.pieces,
      grossWeightKg: d.grossWeightKg,
      note: i.note,
      requestedById: i.requestedById,
      requestedByName: emails.get(i.requestedById) || i.requestedByName || recorded?.requestedByName || "",
      requestedAt: i.requestedAt.toISOString(),
      decidedById: i.decidedById,
      decidedByName: (i.decidedById && emails.get(i.decidedById)) || i.decidedByName || recorded?.decidedByName || null,
      decidedAt: i.decidedAt?.toISOString() ?? null,
      priceEurPerPiece: d.priceEurPerPiece,
      comment: i.comment,
      answerSeenAt: i.answerSeenAt?.toISOString() ?? null,
    },
  };
}

// A warehouse question or answer also goes to the quote's chat, as a message of the one who asked
// or answered (`ctx`: who, by e-mail), so the conversation about the quote has it (and the
// notification under the bell leads to it). The quote is already saved: a chat that cannot be
// written is logged, not refused.
async function postInquiryToChat(actor: Actor, ctx: LifecycleContext, quoteNumber: string, message: string): Promise<void> {
  try {
    await quoteCommentRepository.createForCompany(actor.companyID, {
      threadRef: quoteThreadOf(quoteNumber),
      quoteNumber,
      authorId: actor.userID,
      authorName: ctx.userEmail,
      message,
      mentionedUserIds: [],
    });
  } catch (err) {
    log.warn("the warehouse inquiry could not be posted to the quote's chat", { quoteNumber, error: String(err) });
  }
}
const MIN_APPROVAL_REASON = 3;
const MAX_APPROVAL_REASON = 500;
const MAX_LIMIT = 200;
// How many quotes one call of the shipments service may bring in step with their shipments.
const MAX_SHIPMENT_SYNC_ITEMS = 200;

// Whatever of a request reaches SQL as an id or a day is checked here first: Postgres would
// answer a text that is neither with an error of its own.
function idOf(value: string, refusal: string): string {
  if (!isUuid(value)) throw APIError.invalidArgument(refusal);
  return value;
}

function dayOf(value: string | undefined, name: string): string | undefined {
  if (!value) return undefined;
  // Postgres has no year 0.
  if (!isRealYmd(value) || value < "0001-01-01") throw APIError.invalidArgument(`${name} must be a real date (YYYY-MM-DD)`);
  return value;
}

// The filter a request asks for. "me" is whoever asks.
function filterOf(actor: Actor, request: SalesQuoteListRequest): SalesQuoteFilter {
  const statuses = (request.statuses ?? "")
    .split(",")
    .map((status) => status.trim())
    .filter(Boolean);
  const unknown = statuses.find((status) => !isShownStatus(status));
  if (unknown !== undefined) throw APIError.invalidArgument(`"${unknown}" is not a quote status`);

  let ownerUserId: string | null | undefined;
  if (request.owner === "me") ownerUserId = actor.userID;
  else if (request.owner === "none") ownerUserId = null;
  else if (request.owner) ownerUserId = idOf(request.owner, 'owner must be "me", "none" or the id of a user');

  return {
    statuses,
    serviceType: request.serviceType,
    direction: request.direction,
    createdFrom: dayOf(request.createdFrom, "createdFrom"),
    createdTo: dayOf(request.createdTo, "createdTo"),
    decidedFrom: dayOf(request.decidedFrom, "decidedFrom"),
    decidedTo: dayOf(request.decidedTo, "decidedTo"),
    validFrom: dayOf(request.validFrom, "validFrom"),
    validTo: dayOf(request.validTo, "validTo"),
    ownerUserId,
    customerId: request.customerId ? idOf(request.customerId, "customerId must be the id of a customer") : undefined,
    followUpDue: request.followUp === "due",
    // Asked with a variant, the family is still the one of its base.
    family: request.familyOf?.trim() ? baseReference(request.familyOf.trim()) : undefined,
    hasShipment: request.hasShipment,
    search: searchTokens(request.search ?? ""),
    columns: columnFiltersOf(request.columnFilters),
  };
}

// The part of the list a request asks for. The sort is passed on as it came: one the list does
// not know - a link or a saved view from another version - gives the newest first there instead
// of failing the request.
function pageOf(request: SalesQuoteListRequest): SalesQuotePage {
  const afterId = request.afterId ? idOf(request.afterId, "afterId must be the id of a quote") : undefined;
  return {
    limit: Math.min(Math.max(Math.trunc(request.limit ?? DEFAULT_LIMIT), 1), MAX_LIMIT),
    // Rows after an id are not counted from anywhere.
    offset: afterId ? 0 : Math.max(Math.trunc(request.offset ?? 0), 0),
    sortBy: request.sortBy ?? "createdAt",
    sortDirection: request.sortDirection ?? "desc",
    afterId,
  };
}

const notFound = () => APIError.notFound("Quote not found");

// A document as an editor sends it, with who it is for taken from the Customer Database as it is
// now (linkForSave): the customer's name and account type by its id, and the picked contact
// person (data.customerContactId) - which must be a contact of that customer - with their name,
// e-mail and phone. Its buying lines linked to a supplier record take the supplier's current name
// (withSupplierNames); when the Customer Database can't be read they keep the names sent.
// `stored`: the document the quote had before, if any. Asked before any write.
async function linkedDocument(data: Record<string, unknown>, stored: Record<string, unknown> | null): Promise<Record<string, unknown>> {
  // A buying or selling line without its type is refused before anything is asked or written.
  const lines = costLinesProblem(data);
  if (lines) throw APIError.invalidArgument(lines);
  const customerId = customerIdOf(data);
  const ids = [...(customerId ? [customerId] : []), ...linkedSupplierIds(data)];
  const refs = ids.length ? await tryCustomerRefs(ids) : null;
  const linked = linkForSave(data, stored, refs);
  if (!linked.ok) {
    if (linked.contactGone) throw APIError.invalidArgument(linked.message).withDetails({ contactGone: true });
    throw linked.code === "invalid" ? APIError.invalidArgument(linked.message) : APIError.unavailable(linked.message);
  }
  return refs ? withSupplierNames(linked.data, refs).data : linked.data;
}

// A won quote makes its customer Active. After the quote is written and outside its lock: the win stands
// even when the customer cannot be updated, which is logged rather than undoing the user's change.
async function activateCustomer(companyId: string, customerId: string | null): Promise<void> {
  if (!customerId) return;
  try {
    // The company is passed along: the hourly reconcile runs without a login.
    await customers.customerActivate({ id: customerId, companyId });
  } catch (err) {
    log.warn("could not make the customer of a won quote Active", { customerId, error: err instanceof Error ? err.message : String(err) });
  }
}
const conflict = () => APIError.aborted("the quote was changed by someone else since it was loaded");
// How such a quote is changed all the same: one that was sent by a revision, a Lost or Replaced one has none to make.
const CLOSED_WAY_OUT: Readonly<Record<string, string>> = { lost: "set it back to Draft to change it", replaced: "change the revision that took its place" };
const closedMeanwhile = (status: string) =>
  APIError.aborted(`the quote is ${quoteStatusLabel(status)}: it stays as it is, so nothing was saved - ${CLOSED_WAY_OUT[status] ?? "change a revision of it"}`);

// A "Shipment (job no.)" column filter finds a quote by any shipment that names it: the quote keeps
// only its first shipment's job number, so the shipments service says which quotes the others name.
// When it does not answer, the quotes are still found by the number they keep, as the search below
// finds them; the list says that the others are missing (mock test SA30-0145).
async function withShipmentReferences(filter: SalesQuoteFilter): Promise<ReferencedFilter> {
  const searched = await withSearchShipmentReferences(filter);
  if (!filter.columns?.some((f) => f.key === "shipment")) return searched;
  try {
    const columns = await Promise.all(
      filter.columns.map(async (f) =>
        f.key === "shipment" ? { ...f, references: (await shipments._internalQuoteReferencesByJob({ jobNumber: f.text })).references } : f,
      ),
    );
    return { ...searched, filter: { ...searched.filter, columns } };
  } catch (err) {
    log.warn("the shipments of the job number filter could not be read", { error: err instanceof Error ? err.message : String(err) });
    return { ...searched, shipmentsUnavailable: true };
  }
}

/** A filter with the quotes its job numbers' shipments name, and whether the shipments service did not say them. */
interface ReferencedFilter {
  filter: SalesQuoteFilter;
  shipmentsUnavailable: boolean;
}

// The search (the list's and the main one) finds a quote by any shipment that names it too, as the
// column filter does (SAL#4). Asked only for the words that can be part of a job number (a digit in
// them): a search by a customer's name does not ask the shipments service at all. When it does not
// answer, the quote is still found by its own text, logged rather than failing the search.
async function withSearchShipmentReferences(filter: SalesQuoteFilter): Promise<ReferencedFilter> {
  const words = filter.search ?? [];
  if (!words.some(isJobNumberWord)) return { filter, shipmentsUnavailable: false };
  try {
    const searchReferences = await Promise.all(
      words.map(async (word) =>
        isJobNumberWord(word) ? (await shipments._internalQuoteReferencesByJob({ jobNumber: unescapeLike(word) })).references : [],
      ),
    );
    return { filter: { ...filter, searchReferences }, shipmentsUnavailable: false };
  } catch (err) {
    log.warn("the shipments naming the searched job numbers could not be read", { error: err instanceof Error ? err.message : String(err) });
    return { filter, shipmentsUnavailable: true };
  }
}

// Where the suppliers a quote is linked to stand, by id (the caller's company: the request's login).
async function linkedSupplierStates(ids: string[]): Promise<Map<string, LinkedSupplierState>> {
  if (!ids.length) return new Map();
  const { states } = await customers._internalSupplierApprovalStates({ ids });
  return new Map(states.map((s) => [s.id, { companyName: s.companyName, status: s.status, comment: s.comment }]));
}

// The names of the company's Shipping terms templates (Sales Settings), read before the lock.
async function termsTemplateNames(): Promise<string[]> {
  try {
    return (await sales.termsList()).data.map((t) => t.name);
  } catch (err) {
    log.warn(err, "the Shipping terms templates could not be read");
    throw APIError.unavailable(TEMPLATES_UNAVAILABLE_MESSAGE);
  }
}

// The same names for one quote as it is handed out, so its sendBlocked holds a deleted template as the
// transition does (Create shipment trusts it): asked only while its prices are open, and not of a Won
// quote's revision, whose terms were won with it. STATES_UNAVAILABLE when Sales Settings does not answer.
async function templatesFor(row: SalesQuoteRecord, at: Date): Promise<TemplateNames | undefined> {
  if (!holdsSending(row, at) || isWonRevision(row.status, row.data)) return undefined;
  try {
    return (await sales.termsList()).data.map((t) => t.name);
  } catch (err) {
    log.warn("the Shipping terms templates could not be read", { error: err instanceof Error ? err.message : String(err) });
    return STATES_UNAVAILABLE;
  }
}

// Where the companies the quotes are linked to stand - their customers and their buying lines'
// suppliers - for what the quotes are handed out with (sendBlocked says beforehand what customerGate
// and supplierGate refuse; Create shipment trusts it): asked once, for the quotes whose prices are
// open. STATES_UNAVAILABLE when the Customer Database does not answer: the quotes are held then.
async function linkedStatesOf(rows: readonly SalesQuoteRecord[], at: Date): Promise<LinkedStates> {
  const open = rows.filter((row) => holdsSending(row, at));
  const ids = [...new Set(open.flatMap((row) => [...linkedCustomerIds(row.data), ...linkedSupplierIds(row.data)]))];
  try {
    return await linkedSupplierStates(ids);
  } catch (err) {
    log.warn("where the quotes' customers and suppliers stand could not be read", { error: err instanceof Error ? err.message : String(err) });
    return STATES_UNAVAILABLE;
  }
}

// The next sailings of the Co-Loading service a Sea LCL quote names (lib/nextSailings), asked of
// Co-Loading with the caller's login as the one quote is read - so a save that names another
// service answers with that one's. Null for any other quote. When Co-Loading does not answer the quote
// still opens, saying so: never as "no sailings" or "closed".
async function nextSailingsOf(data: unknown): Promise<QuoteNextSailings | null> {
  const serviceId = coLoadingServiceOf(data);
  if (!serviceId) return null;
  try {
    return nextSailingsAnswer(serviceId, await shipments._internalCoLoadingNextSailings({ serviceId }));
  } catch (err) {
    log.warn("the next sailings of a quote's Co-Loading service could not be read", { serviceId, error: err instanceof Error ? err.message : String(err) });
    return nextSailingsUnavailable(serviceId);
  }
}

// The rules refuse in words meant for the user; the API adds what kind of refusal it is.
function ruled<T>(run: () => T): T {
  try {
    return run();
  } catch (err) {
    if (err instanceof LifecycleError) {
      throw err.code === "invalid" ? APIError.invalidArgument(err.message) : APIError.failedPrecondition(err.message);
    }
    throw err;
  }
}

// Who acts and when. The one who acts is recorded by e-mail, as every person is: in the history,
// as the owner of a quote they create, on an approval or a warehouse question. An e-mail that
// cannot be resolved stays empty: the history line then still records the user id, and the quote
// still belongs to the user.
function contextOf(actor: Actor, at: Date, people: People): LifecycleContext {
  return { at, today: businessDay(at), userId: actor.userID, userEmail: people.emails.get(actor.userID) ?? "" };
}

// The row of a quote created now: a Draft of whoever creates it, in the columns and - as their
// mirror and the first history line - in the document.
function newRow(ctx: LifecycleContext, fields: Record<string, unknown>): (reference: string) => NewSalesQuote {
  const { state, entry } = newQuote(ctx);
  const lifecycle = { ...mirrorOf(state).set, timeline: [entry] };
  return (reference) => ({
    data: newDocument(reference, fields, lifecycle),
    ...columnsOf(state),
    // The owner is a user from the start: there is no text left to compare with the users.
    ownerMatchCheckedAt: ctx.at,
  });
}

// Today's ČNB rates and ROE % as a quote stores them when it is sent. Fetched before a quote is
// locked: a slow answer from the fx service must not hold the row lock and block every save of
// the quote. Rates are stamped even when ČNB's latest fixing is missing (fxRatesOn then answers
// with the last one it has); the stamp says which day it is.
async function todaysFx(): Promise<StoredFx> {
  const r = await fx.fxRatesOn({});
  return {
    date: r.date,
    fixingDate: r.fixingDate,
    roePct: r.roePct,
    rates: Object.fromEntries(r.rates.map((x) => [x.currency, x.rate])),
    lockedAt: new Date().toISOString(),
  };
}

// The same for a quote that may not need them: one that has its stored rates becomes Won or Feedback
// while the rate service is down. Why they could not be read is kept, and told only for a quote that
// is to store them (fxToStore) - known for certain only under the lock.
type TodaysFx = StoredFx | { failed: unknown };
const tryTodaysFx = (): Promise<TodaysFx> => todaysFx().catch((failed: unknown) => ({ failed }));

function fxToStore(status: string, stored: unknown, today: TodaysFx | undefined): { fx: StoredFx | null } | undefined {
  if (!today || !("failed" in today)) return fxWriteFor(status, stored, today);
  if (needsTodaysFx(status, stored)) throw today.failed;
  return fxWriteFor(status, stored, undefined);
}

// A quote's reference carries the letters of its Freight Mode while the quote is open: Draft, Ready
// to Send, Quoted, Feedback or Revised, not Expired by its validity (lib/salesReference). Won, Lost,
// Expired and Replaced quotes keep the reference they closed with - and so does one that went out
// (owner's answer Q33, User Council 20 Nov 2026): the customer has it under that reference, also when
// it is reopened as a Draft or revised in place and given another Freight Mode. A revision (-R1) is a
// new quote not sent yet: its letters follow until it goes out. Went out as wasEverSent tells it, so
// also a Draft whose history says it left Quoted though no sent date was kept for it.
function lettersFollow(quote: SalesQuoteRecord, today: string): boolean {
  if (wasEverSent(stateOf(quote), isPlainObject(quote.data) ? quote.data.timeline : undefined)) return false;
  return OPEN.includes(effectiveStatus(quote.status, quote.validUntil, today));
}

/**
 * The quote under the reference its Freight Mode gives it: renamed (with what this service keeps
 * under it) when the letters differ and it is open, and the other services told (quote-renamed).
 * The quote as it is then; as it was when it is closed, already right, or no longer under its
 * reference (renamed or deleted in this very moment).
 */
async function followLetters(companyId: string, quote: SalesQuoteRecord, at: Date): Promise<SalesQuoteRecord> {
  if (!lettersFollow(quote, businessDay(at))) return quote;
  const to = salesReferenceFor(quote.quoteNumber, isPlainObject(quote.data) ? quote.data.serviceType : undefined);
  if (to === quote.quoteNumber) return quote;
  let renamed: SalesQuoteRecord | null;
  try {
    renamed = await quoteRenameRepository.rename(companyId, quote.quoteNumber, to);
  } catch (err) {
    // Another quote holds that reference (none should: numbers are counted without letters).
    if (!isUniqueViolation(err)) throw err;
    log.warn("quote reference not renamed: the new one is taken", { companyId, from: quote.quoteNumber, to });
    return quote;
  }
  if (!renamed) return quote;
  // Owed with the rename (its outbox row): published now, and again by the cron when that fails.
  await deliverQuoteEvents(renamed.id);
  return renamed;
}

// Open quotes from before the letters - and any whose rename did not get through - take them on
// the company's first read of quotes after the server starts. Once per company and process: a read
// never waits on it again, and a failure is logged and tried at the next start.
const lettersChecked = new Set<string>();
async function lettersCaughtUp(companyId: string): Promise<void> {
  if (lettersChecked.has(companyId)) return;
  lettersChecked.add(companyId);
  try {
    const at = new Date();
    for (const quote of await salesQuoteRepository.openQuotes(companyId)) await followLetters(companyId, quote, at);
  } catch (err) {
    log.error(err, "open quotes did not all take the letters of their Freight Mode", { companyId });
  }
}

// Throws when the policy says the quote may not be deleted, as it is shown at `at` (salesPolicy
// quoteDeletePermission). `replaces`: the Replaced quote it is the revision of, null when that was
// not looked up; `followedBy`: the first live quote that follows on from it (a variant or a
// revision), null when there is none or that was not looked up. A shipment linked or what the quote is stops everybody, so it is the request
// that cannot be met as things stand; otherwise it is this user who may not.
function refuseDelete(actor: Actor, quote: SalesQuoteRecord, at: Date, replaces: string | null, followedBy: string | null): void {
  const state = stateOf(quote);
  const everSent = wasEverSent(state, isPlainObject(quote.data) ? quote.data.timeline : undefined);
  const shown = effectiveStatus(state.status, state.validUntil, businessDay(at));
  const permission = quoteDeletePermission(actor, { ...state, status: shown, everSent, replaces, followedBy });
  if (permission.allowed) return;
  throw permission.blockedBy === "role" ? APIError.permissionDenied(permission.reason) : APIError.failedPrecondition(permission.reason);
}

// The document of a quote whose prices are open with the last valid day of its tariffs as it is now: a
// tariff's end can be moved after the night noted it on the lines, and Pricing and the moves to Ready to
// Send and Quoted warn by it. A read only shows it - the night, or the next save, stores it. As given when
// the tariffs can't be read.
async function withTariffDays(data: Record<string, unknown>, quoteNumber: string, at: Date): Promise<Record<string, unknown>> {
  const refs = tariffRefsOf(data);
  if (!refs.length) return data;
  try {
    const { checks } = await tariffs._quoteTariffRefs({ date: businessDay(at), refs });
    return withCurrentValidTo(data, checks);
  } catch (err) {
    log.warn(err, "the last valid days of a quote's tariffs could not be read", { quoteNumber });
    return data;
  }
}

class SalesQuoteService {
  // What every read of sales quotes starts with: quotes written by code from before the server
  // owned the lifecycle get their columns, and owner texts nobody compared with the users yet
  // are matched to them.
  async catchUp(companyId: string): Promise<void> {
    await salesQuoteRepository.adoptPending(companyId);
    await ownerBackfillService.ensureOwnersMatched(companyId);
    await lettersCaughtUp(companyId);
  }

  // A stored quote as the API hands it out. One whose owner is still a text nobody compared with
  // the users - older code wrote it and no list read has seen it since; as a rule this request
  // is what adopted it - is matched first: what the user may do with the owner is told from the
  // owner user, and PUT owner would judge such a text as the user it names.
  private async item(quote: SalesQuoteRecord, people: People, actor: Actor, at: Date): Promise<SalesQuoteItem> {
    let stored = quote;
    if (quote.ownerUserId === null && quote.ownerMatchCheckedAt === null) {
      await ownerBackfillService.matchOwners(actor.companyID);
      stored = (await salesQuoteRepository.loadSales(actor.companyID, quote.quoteNumber)) ?? quote;
    }
    // Whether a Draft is the revision a Replaced quote handed its offer on to, or the original offer
    // of a variant or revision: the page then does not offer the delete the server refuses. Asked
    // of a Draft only - nothing else is deleted.
    const draft = stored.status === "draft";
    const [margins, states, templates, replaces, followUps, nextSailings, data] = await Promise.all([
      marginsFor(actor.companyID, [stored], at),
      linkedStatesOf([stored], at),
      templatesFor(stored, at),
      draft ? salesQuoteRepository.liveReplacedBy(actor.companyID, stored.quoteNumber) : null,
      draft ? salesQuoteRepository.liveFollowUps(actor.companyID, [stored.quoteNumber]) : null,
      nextSailingsOf(stored.data),
      isPlainObject(stored.data) && isTariffCheckable(stored.status, stored.data) ? withTariffDays(stored.data, stored.quoteNumber, at) : stored.data,
    ]);
    return { ...toItem({ ...stored, data }, people.emails, actor, at, margins, states, replaces, followUps?.get(stored.quoteNumber) ?? null, templates), nextSailings };
  }

  // The sales quotes of the company: one page of a filtered, sorted list, or - with afterId -
  // the next rows by id for a caller that loads everything. Each quote is judged at one and the
  // same moment by the filter (in SQL) and by what it is handed out with (status shown,
  // follow-up flag), so the two cannot disagree. The total is the real number of matches.
  async list(actor: Actor, request: SalesQuoteListRequest): Promise<PaginatedResponse<SalesQuoteItem> & { shipmentsUnavailable: boolean }> {
    const { filter, shipmentsUnavailable } = await withShipmentReferences(filterOf(actor, request));
    const page = pageOf(request);
    await this.catchUp(actor.companyID);
    const at = new Date();
    // Read first: a list is sorted and searched by the owner as it shows them (by the user's
    // e-mail; a search finds them by name too).
    const people = await companyPeople(actor);
    const { rows, total } = await salesQuoteRepository.list(
      actor.companyID,
      filter,
      page,
      { today: businessDay(at), dueBefore: followUpDueBefore(at) },
      people.users,
    );
    // The Drafts that are the original offer of a variant or revision: the list does not offer their delete.
    const drafts = rows.filter((row) => row.status === "draft").map((row) => row.quoteNumber);
    const [margins, states, followUps] = await Promise.all([
      marginsFor(actor.companyID, rows, at),
      linkedStatesOf(rows, at),
      salesQuoteRepository.liveFollowUps(actor.companyID, drafts),
    ]);
    return {
      pagination: { total, offset: page.offset, limit: page.limit },
      shipmentsUnavailable,
      data: rows.map((row) => toItem(row, people.emails, actor, at, margins, states, undefined, followUps.get(row.quoteNumber) ?? null)),
    };
  }

  /**
   * The main search (the top bar): the newest quotes the Quotes list's search finds by these words
   * - the same quotes the list holds for this user, read the same way - and how many in all.
   */
  async searchMain(actor: Actor, search: string, limit: number): Promise<SearchQuotesResponse> {
    const own = filterOf(actor, { search });
    if (!own.search?.length) return { items: [], total: 0 };
    // By a later shipment's job number too, as the list's search (SAL-0048: missed here at first).
    const { filter } = await withSearchShipmentReferences(own);
    await this.catchUp(actor.companyID);
    const at = new Date();
    const people = await companyPeople(actor);
    const { rows, total } = await salesQuoteRepository.list(
      actor.companyID,
      filter,
      { limit, offset: 0, sortBy: "createdAt", sortDirection: "desc" },
      { today: businessDay(at), dueBefore: followUpDueBefore(at) },
      people.users,
    );
    return {
      items: rows.map((row) => {
        const item = toItem(row, people.emails, actor, at);
        // The item's document: its ports as a sea quote shows them (mock council S4-1).
        const data = isPlainObject(item.data) ? item.data : {};
        return {
          id: item.id,
          quoteNumber: item.quoteNumber,
          customerName: docText(data, "customerName"),
          customerId: item.customerId,
          status: item.effectiveStatus,
          pol: docText(data, "pol") || docText(data, "origin"),
          pod: docText(data, "pod") || docText(data, "destination"),
          validUntil: item.validUntil,
          ownerEmail: item.ownerName ?? "",
        };
      }),
      total,
    };
  }

  async get(actor: Actor, quoteNumber: string): Promise<SalesQuoteItem> {
    await this.catchUp(actor.companyID);
    const quote = await salesQuoteRepository.loadSales(actor.companyID, quoteNumber);
    if (!quote) throw notFound();
    return this.item(quote, await companyPeople(actor), actor, new Date());
  }

  // A new quote. The reference is assigned here, inside the insert, so two people creating at
  // once get two different numbers: QCZ + today's business day + that day's sequence.
  async create(actor: Actor, fields: Record<string, unknown>): Promise<SalesQuoteItem> {
    const document = await linkedDocument(fields, null);
    const at = new Date();
    const people = await companyPeople(actor);
    const prefix = salesPrefix(businessDay(at));
    const quote = await salesQuoteRepository.createWithReference(
      actor.companyID,
      prefix,
      // With the letters of its Freight Mode when it comes with one (lib/salesReference).
      (existing) => salesReferenceFor(formatReference(prefix, nextSequence(prefix, existing)), document.serviceType),
      newRow(contextOf(actor, at, people), document),
    );
    return toItem(quote, people.emails, actor, at, await marginsFor(actor.companyID, [quote], at));
  }

  // A variant of an existing quote: its reference with the next free -2, -3, ... The content is
  // what the caller chose to copy; the variant is a new Draft of whoever made it.
  async duplicate(actor: Actor, quoteNumber: string, fields: Record<string, unknown>): Promise<SalesQuoteItem> {
    const source = await salesQuoteRepository.loadSales(actor.companyID, quoteNumber);
    if (!source) throw notFound();
    // Judged against the quote it is copied from: a contact it is linked to stays linked, also when
    // the caller does not send the link, and one deleted since is dropped instead of refused.
    // Asked before the lock below: other services are not called while the row is held.
    const sourceData = isPlainObject(source.data) ? source.data : {};
    // A new tariff rate its copied lines still wait for goes with them, as in a save (SAL#10),
    // and so does what the night already told of them.
    const document = keepToldUnchecked(keepWaitingTariffUpdates(await linkedDocument(fields, sourceData), sourceData), sourceData);
    // Variants always branch off the base, also when a variant is the one being duplicated.
    const base = baseReference(source.quoteNumber);
    const at = new Date();
    const people = await companyPeople(actor);
    // Inserted with the quote copied from locked and read again (createVariantOf): one deleted meanwhile is not
    // copied, and a delete at the same moment then finds the copy and is refused - none is left without its original.
    const quote = await salesQuoteRepository.createVariantOf(
      actor.companyID,
      source.quoteNumber,
      `${base}-`,
      (existing) => salesReferenceFor(nextVariant(base, existing), document.serviceType),
      newRow(contextOf(actor, at, people), document),
    );
    if (!quote) throw notFound();
    return toItem(quote, people.emails, actor, at, await marginsFor(actor.companyID, [quote], at));
  }

  // A save of the document by the Sales editor. Written only while the document is still the
  // version the editor loaded; status, validity, owner and history stay as stored whatever the
  // editor's copy holds.
  async save(actor: Actor, quoteNumber: string, data: Record<string, unknown>, expectedDataVersion: number): Promise<SalesQuoteItem> {
    const { companyID } = actor;
    // Loaded first, so a quote older code left without columns is adopted before the save looks for it.
    const stored = await salesQuoteRepository.loadSales(companyID, quoteNumber);
    if (!stored) throw notFound();
    const people = await companyPeople(actor);
    requireEdit(actor, stored, people);
    if (stored.dataVersion !== expectedDataVersion) throw conflict();
    // A quote that went out stays what the customer was given, its details as well as its prices:
    // a save keeps the whole document as stored. The version check
    // below makes this the status saved on. The revision of a Won quote stays open (isWonRevision).
    const closed = pricingClosed(stored);
    const storedData = isPlainObject(stored.data) ? stored.data : {};
    // A change of it is refused, not dropped in silence: a page left open since the quote closed would
    // say "saved" (mock test 0604). A conflict, as after a colleague's save: the page loads the quote again.
    if (closed && changesDocument(storedData, data)) throw closedMeanwhile(stored.status);
    const carry = closed ? closedCarryKeys(storedData, data) : carryKeys();
    // An open quote names its customer and contact as the Customer Database has them now, so an
    // editor's older copy cannot bring back a name that changed since it was loaded. Nor does it drop
    // the last valid day the night noted on its tariff lines without a new version (mock council S2-6 / M4).
    // Nor a new tariff rate its lines still wait for (SAL#10).
    // The day the tariffs have now goes on those lines, as the page was shown it (withTariffDays).
    const at = new Date();
    const document = closed
      ? data
      : await withTariffDays(keepWaitingTariffUpdates(keepNotedValidTo(await linkedDocument(data, storedData), storedData), storedData), stored.quoteNumber, at);
    const ctx = contextOf(actor, at, people);
    const approved = closed ? [] : approvedRates(storedData, document);
    // Under the reference as stored: the page may still hold one from before a change of letters.
    const saved = await salesQuoteRepository.saveDocument(
      companyID,
      stored.quoteNumber,
      { data: document, carry },
      { dataVersion: expectedDataVersion },
      // Who approved a new tariff rate, and when, is told in the quote's history.
      ...(approved.length ? [{ entries: approved.map((comment) => pricingEntry("tariff", comment, ctx)) }] : []),
    );
    // Nothing was written: somebody saved, or deleted, the quote in this very moment.
    if (!saved) throw (await salesQuoteRepository.loadSales(companyID, quoteNumber)) ? conflict() : notFound();
    return this.item(await followLetters(companyID, saved, at), people, actor, at);
  }

  // A change of status, with everything it stamps and its history line. Setting the status the
  // quote already has changes nothing and says so. As every change of a quote, it is refused to who
  // may not change it (requireEdit).
  async transition(actor: Actor, quoteNumber: string, request: TransitionRequest): Promise<{ quote: SalesQuoteItem; changed: boolean }> {
    const at = new Date();
    const people = await companyPeople(actor);
    const ctx = contextOf(actor, at, people);
    // Only a status the quote may be sent with can need them; read before the lock (see todaysFx).
    const today = mayStampFx(request.to) ? await tryTodaysFx() : undefined;
    // So is what a margin is judged with, for the moves a margin below the floor blocks: worked out
    // from the quote as it is before the lock - its freight mode is checked again under it.
    const before = MARGIN_GATED_STATUSES.includes(request.to) ? await salesQuoteRepository.loadSales(actor.companyID, quoteNumber) : null;
    const margins = before ? await marginsFor(actor.companyID, [before], at) : undefined;
    // And where its linked suppliers stand: a new one waiting for a manager, or declined, holds the quote.
    // Asked only for a move the gates hold (not Quoted → Won); one that turns out gated under the lock
    // with a linked supplier nobody looked up is tried again (supplierGate's unknown).
    const gatedBefore = (q: SalesQuoteRecord) => isGatedMove(effectiveStatus(stateOf(q).status, q.validUntil, ctx.today), request.to);
    const suppliers =
      before && gatedBefore(before)
        ? await linkedSupplierStates([...linkedSupplierIds(before.data), ...linkedCustomerIds(before.data)]).catch((err: unknown) => {
            log.warn(err, "where the quote's customer and suppliers stand could not be read");
            throw APIError.unavailable(STATES_UNAVAILABLE_MESSAGE);
          })
        : undefined;
    // And the names of the Shipping terms templates there are (none read: the move is not a gated one).
    const templates = before && gatedBefore(before) ? await termsTemplateNames() : undefined;
    const result = await salesQuoteRepository.withLockedQuote(actor.companyID, quoteNumber, async (quote, tx) => {
      requireEdit(actor, quote, people);
      if (request.expectedDataVersion !== undefined && request.expectedDataVersion !== quote.dataVersion) throw conflict();
      const state = stateOf(quote);
      const change = ruled(() => {
        if (request.expectedStatus !== undefined) expectStatus(state, request.expectedStatus, ctx.today);
        return applyTransition(state, request, ctx);
      });
      if (!change.changed) return { quote, changed: false };
      // What the cargo no longer bears - the heavy-pieces surcharge of a shipment under 2 t, the
      // reason for no Overweight surcharge on a quote not overweight - is taken off as the status
      // changes, as the Sales page saves it before it asks (staleCargo.utils), while the prices are
      // open. The move is judged on the quote as it is then stored.
      const stale = pricingClosed(quote) ? null : staleCargo(quote.data);
      const data = stale && isPlainObject(quote.data) ? withoutStaleCargo(quote.data, stale) : quote.data;
      // A margin below its mode's floor goes out - or is Won without going out - only with a
      // manager's approval that covers it; pieces of 12.5 t or more only once the warehouse approved them.
      let serverKeys: Record<string, unknown> | undefined;
      if (isGatedMove(effectiveStatus(state.status, state.validUntil, ctx.today), request.to)) {
        // A mode chosen since the rates were read is judged against a floor nobody read: try again.
        if (guardrailModeOf(data) !== guardrailModeOf(before?.data)) throw conflict();
        const modeGate = freightModeGateMessage(data);
        if (modeGate) throw APIError.failedPrecondition(modeGate);
        // A Sea FCL quote has a profit on every container type it offers.
        const profitGate = fclProfitGateMessage(data, margins);
        if (profitGate) throw APIError.failedPrecondition(profitGate);
        // Its Shipping terms come from a template, chosen before it goes on.
        const termsGate = shippingTermsGateMessage(data);
        if (termsGate) throw APIError.failedPrecondition(termsGate);
        // One that is still there: a deleted template's old texts do not go out.
        if (!templates) throw conflict();
        const deletedTermsGate = deletedTermsGateMessage(data, templates);
        if (deletedTermsGate) throw APIError.failedPrecondition(deletedTermsGate);
        // No box over what its type takes, and a reefer with its set-point.
        const containerGate = containerGateMessage(data);
        if (containerGate) throw APIError.failedPrecondition(containerGate);
        // Sea LCL priced for the minimum W/M at least: a quote nobody opened since that came is not sent below it.
        const lclGate = lclMinimumGateMessage(data);
        if (lclGate) throw APIError.failedPrecondition(lclGate);
        // Nor one priced for another cargo than it has now: changed by a document read, not opened since (DR30-2215).
        const cargoGate = pricedCargoGateMessage(data);
        if (cargoGate) throw APIError.failedPrecondition(cargoGate);
        // A rail or ocean tariff prices only its Trade Direction: a line priced in the other is priced again first.
        const directionGate = tariffDirectionGateMessage(data);
        if (directionGate) throw APIError.failedPrecondition(directionGate);
        // A new tariff rate is approved knowingly first.
        const tariffUpdateGate = tariffUpdateGateMessage(data);
        if (tariffUpdateGate) throw APIError.failedPrecondition(tariffUpdateGate);
        // Nor one priced for a port, an address, a cargo or containers the quote no longer has.
        const tariffRecheckGate = tariffRecheckGateMessage(data);
        if (tariffRecheckGate) throw APIError.failedPrecondition(tariffRecheckGate);
        // Judged as the quote will be once moved: a validity the sending sets is part of what an approval covers (D10).
        const judged = isPlainObject(data) ? { ...data, validUntil: change.state.validUntil ?? undefined } : data;
        const margin = margins ? roadMargin(judged, margins) : null;
        if (margin?.needsApproval) throw APIError.failedPrecondition(marginGateMessage(margin));
        const inquiryGate = inquiryGateMessage(data, "ready_to_send");
        if (inquiryGate) throw APIError.failedPrecondition(inquiryGate);
        // A supplier linked since they were read is judged by nobody: try again. A supplier only typed holds it too.
        const supplierCheck = supplierGate(data, suppliers ?? new Map());
        if (supplierCheck.unknown) throw conflict();
        if (supplierCheck.message) throw APIError.failedPrecondition(supplierCheck.message);
        // Nor to a company that registered through a link and has not been approved yet.
        const customerCheck = customerGate(data, suppliers ?? new Map());
        if (customerCheck.unknown) throw conflict();
        if (customerCheck.message) throw APIError.failedPrecondition(customerCheck.message);
        // Quoted, it is with the customer: it names them, a price, and how long it holds.
        const quotedGate = request.to === "quoted" ? quotedGateMessage(data, change.state.validUntil) : null;
        if (quotedGate) throw APIError.failedPrecondition(quotedGate);
        // An approval given before the quote had a validity covers the one it is sent with, and no later one.
        const stamped = approvalWithValidity(data, change.state.validUntil);
        if (stamped) serverKeys = { marginApproval: stamped };
      }
      // The customer is given totals worked out with the ČNB rates and ROE % of the moment it is
      // sent: they are stored then and never change; back in a draft status they are dropped
      // (see lib/quoteFx). That writes the document, hence a new version of it - and only then, or
      // when the cargo took something off.
      const fxKeys = fxToStore(change.state.status, quote.data, today);
      const document = stale ? { ...stale.set, ...fxKeys } : fxKeys;
      const written = await salesQuoteRepository.writeLifecycle(tx, quote, {
        state: change.state,
        entries: [change.entry],
        document,
        ...(stale?.drop.length ? { drop: stale.drop } : {}),
        ...(serverKeys ? { serverKeys } : {}),
      });
      return { quote: written, changed: true };
    });
    if (!result) throw notFound();
    if (result.changed && request.to === "won") await activateCustomer(actor.companyID, result.quote.customerId);
    return { quote: await this.item(result.quote, people, actor, at), changed: result.changed };
  }

  // A quote that was sent, revised: a new quote - its reference with the next -R1, -R2, ... and
  // everything the quote holds, prices included - is made Revised, so it can be priced again and
  // sent; the quote itself becomes Replaced and stays as the record of what the customer was
  // given. Both happen in one transaction or not at all.
  // A Won quote is revised the same way - a delayed shipment, a validity running out - but its
  // revision stays Won and takes over the shipments that named the quote: their Sales Number is
  // moved to the revision once it exists. Should that fail, the revision is still made and the
  // answer says so (`warning`): the shipments then still name the Replaced quote. An invoiced one
  // stays with the quote it was invoiced from, and the answer names it. The loading plans
  // linked to any revised quote move the same way, and a failed move is told in `warning` too.
  async revise(
    actor: Actor,
    quoteNumber: string,
    expectedDataVersion?: number,
    expectedStatus?: string,
  ): Promise<{ quote: SalesQuoteItem; revision: SalesQuoteItem; warning?: string }> {
    const at = new Date();
    const people = await companyPeople(actor);
    const ctx = contextOf(actor, at, people);
    const root = revisionRoot(quoteNumber);
    // A revision is an open quote again: it names its customer and contact as the Customer Database
    // has them now, not as the quote recorded them when it was sent. Read before the lock.
    const source = await salesQuoteRepository.loadSales(actor.companyID, quoteNumber);
    const refs = source?.customerId ? await tryCustomerRefs([source.customerId]) : null;
    let won = false;
    const result = await salesQuoteRepository.revise(actor.companyID, quoteNumber, `${root}-R`, (quote, existing) => {
      requireEdit(actor, quote, people);
      if (expectedDataVersion !== undefined && expectedDataVersion !== quote.dataVersion) throw conflict();
      // The status the user saw: a status change writes no document, so the version alone misses a
      // Quoted quote made Won meanwhile - revising that would make a Won revision take its shipments.
      if (expectedStatus !== undefined) ruled(() => expectStatus(stateOf(quote), expectedStatus, ctx.today));
      const reference = salesReferenceFor(
        nextRevision(revisionRoot(quote.quoteNumber), existing),
        isPlainObject(quote.data) ? quote.data.serviceType : undefined,
      );
      const state = stateOf(quote);
      const replaced = ruled(() => applyRevision(state, reference, ctx));
      const fresh = revisionOf(state, quote.quoteNumber, ctx);
      won = state.status === "won";
      const recorded = isPlainObject(quote.data) ? quote.data : {};
      // Only copies that are linked by id; a contact name is not guessed here (that is the backfill's).
      const fields = refs && quote.customerId && quote.customerId === source?.customerId ? withRefresh(recorded, refreshCopies(recorded, refs, { linkByName: false })) : recorded;
      // The prices go with what they were given: the tariff pricing they came from and the
      // approval of their margin - the server's keys, which newDocument leaves out.
      const carried = ["roadPricing", "marginApproval", "warehouseInquiry"] as const;
      const priced: Record<string, unknown> = Object.fromEntries(carried.filter((key) => key in fields).map((key) => [key, fields[key]]));
      if (won) priced.wonRevisionOf = quote.quoteNumber;
      return {
        reference,
        row: {
          data: { ...newDocument(reference, fields, { ...mirrorOf(fresh.state).set, timeline: [fresh.entry] }), ...priced },
          ...columnsOf(fresh.state),
          // The owner is the quote's, already a user or already compared with the users.
          ownerMatchCheckedAt: quote.ownerMatchCheckedAt ?? at,
        },
        // The quote names its revision, for the screens that lead from the one to the other.
        write: { state: replaced.state, entries: [replaced.entry], document: { replacedBy: reference } },
      };
    }, async (tx, quote, revision) => {
      // A question still waiting goes with the prices to the revision: there it can be answered.
      await quoteInquiryRepository.moveOpen(actor.companyID, quote.id, { id: revision.id, quoteNumber: revision.quoteNumber }, tx);
    });
    if (!result) throw notFound();
    let warning: string | undefined;
    let { quote: revised, revision } = result;
    if (won) {
      try {
        const { moved, invoiced } = await shipments._internalShipmentsMoveQuote({ from: revised.quoteNumber, to: revision.quoteNumber });
        // The shipments told both quotes: read them again for their links.
        if (moved.length || invoiced.length) {
          revised = (await salesQuoteRepository.loadSales(actor.companyID, revised.quoteNumber)) ?? revised;
          revision = (await salesQuoteRepository.loadSales(actor.companyID, revision.quoteNumber)) ?? revision;
        }
        // An invoiced shipment belongs to the offer it was invoiced from: whoever revised it is told.
        if (invoiced.length) {
          warning = `${invoiced.length === 1 ? "Shipment" : "Shipments"} ${invoiced.join(", ")} ${invoiced.length === 1 ? "is" : "are"} invoiced and ${invoiced.length === 1 ? "stays" : "stay"} with ${revised.quoteNumber}`;
        }
      } catch (err) {
        log.warn(err, "the shipments of a revised Won quote could not be moved to its revision", { quoteNumber: revised.quoteNumber, revision: revision.quoteNumber });
        warning = `The shipments of ${revised.quoteNumber} could not be moved to ${revision.quoteNumber} - change their Sales Reference to ${revision.quoteNumber}`;
      }
    }
    // The loading plans linked to the quote go with it to its revision, Won or not. Should that
    // fail, the revision still stands and the answer says so, as for the shipments: a plan left
    // behind still opens, linked to the Replaced quote, until someone links it to the revision.
    try {
      await loadingPlanner._internalPlansMoveQuote({ fromQuoteId: revised.id, toQuoteId: revision.id, toReference: revision.quoteNumber });
    } catch (err) {
      log.warn(err, "the loading plans of a revised quote could not be moved to its revision", { quoteNumber: revised.quoteNumber, revision: revision.quoteNumber });
      const plans = `The loading plans of ${revised.quoteNumber} could not be moved to ${revision.quoteNumber} - link them to ${revision.quoteNumber} in the Loading Planner`;
      warning = warning ? `${warning}. ${plans}` : plans;
    }
    // The tariffs behind its prices may have been replaced while the quote was with the customer: the
    // revision is checked now, not only at night, so it can't go out at the old price unnoticed.
    try {
      if (await checkQuote({ companyId: actor.companyID, quoteNumber: revision.quoteNumber }, businessDay(at), at)) {
        revision = (await salesQuoteRepository.loadSales(actor.companyID, revision.quoteNumber)) ?? revision;
      }
    } catch (err) {
      log.warn(err, "the tariffs behind a revision could not be checked", { revision: revision.quoteNumber });
      const unread = `The tariffs behind ${revision.quoteNumber} could not be checked - check its prices under Tariffs available before it goes out`;
      warning = warning ? `${warning}. ${unread}` : unread;
    }
    const margins = await marginsFor(actor.companyID, [revised, revision], at);
    return {
      quote: toItem(revised, people.emails, actor, at, margins),
      revision: toItem(revision, people.emails, actor, at, margins),
      ...(warning ? { warning } : {}),
    };
  }

  // What the road margin of a quote is judged with, read from the quote as it is before any lock.
  // The quote may change before it is locked; a currency it then needs and was not read counts as
  // a missing rate, never as converted at 1.
  private async marginsOf(companyId: string, quoteNumber: string, at: Date): Promise<MarginContext | undefined> {
    const quote = await salesQuoteRepository.loadSales(companyId, quoteNumber);
    return quote ? marginsFor(companyId, [quote], at) : undefined;
  }

  // Prices the road transport of a quote from the trucking tariffs: the customer's sell price (or
  // the Standard list's) and the chosen haulier's buy price on one service level. The quote's
  // trucking lines are replaced by the new ones - every other line stays - and a margin approval
  // given before no longer holds. Rated before the lock: the trucking service is not called while
  // the row is held.
  async roadPrice(actor: Actor, quoteNumber: string, request: RoadPriceRequest): Promise<{ quote: SalesQuoteItem; result: RateLevelResult }> {
    const stored = await salesQuoteRepository.loadSales(actor.companyID, quoteNumber);
    if (!stored) throw notFound();
    const people = await companyPeople(actor);
    const expectPriceable = (quote: SalesQuoteRecord) => {
      requireEdit(actor, quote, people);
      if (quote.dataVersion !== request.expectedDataVersion) throw conflict();
      // The revision of a Won quote stays Won with its prices open: priced again like an open quote.
      if (isWonRevision(quote.status, quote.data)) return;
      if (DECIDED_STATUSES.includes(quote.status)) throw APIError.failedPrecondition("A won or lost quote cannot be priced again");
      if (PRICING_CLOSED.includes(quote.status)) throw APIError.failedPrecondition("A quote that was sent cannot be priced again - revise it");
    };
    expectPriceable(stored);

    const at = new Date();
    // Trucking's internal rating: its public one is for Trucking's own pages (Owl Council 3, T1).
    // Only a level Trucking offers (switched on) is priced (TRC-1900); the overnight check leaves it out.
    const rated = await trucking._internalTruckingRate({ ...rateRequestOf(request.road, request.serviceLevel, stored.customerId, businessDay(at)), offeredOnly: true, quoteNumber });
    const result = rated.results.find((r) => r.serviceLevel === request.serviceLevel);
    if (!result) throw APIError.invalidArgument(`The service level ${request.serviceLevel} is not set up or is switched off in Trucking`);
    const choice = choosePricing(result, request.haulierCustomerId);
    if (!choice.ok) throw APIError.invalidArgument(choice.reason);
    const { sell, buy } = choice;
    const roadPricing = roadPricingOf(result, sell, buy, rated.ratedAt);
    const sellLines = truckingLines(sell, result.serviceLevel);
    const buyLines = buy ? truckingLines(buy, result.serviceLevel, { name: buy.ownerName ?? "", customerId: buy.ownerCustomerId ?? "" }) : [];

    const ctx = contextOf(actor, at, people);
    const written = await salesQuoteRepository.withLockedQuote(actor.companyID, quoteNumber, async (quote, tx) => {
      expectPriceable(quote);
      const data = isPlainObject(quote.data) ? quote.data : {};
      return salesQuoteRepository.writeLifecycle(tx, quote, {
        state: stateOf(quote),
        entries: [pricingEntry("road_price", pricedComment(roadPricing), ctx)],
        document: {
          road: request.road,
          roadPricing,
          ...withoutRoadUpdates(data),
          sellingLines: replaceTruckingLines(data.sellingLines, sellLines),
          buyingLines: replaceTruckingLines(data.buyingLines, buyLines),
        },
        drop: ["marginApproval"],
      });
    });
    if (!written) throw notFound();
    return { quote: await this.item(written, people, actor, at), result };
  }

  // A manager approves the road margin of a quote that is below the Trucking floor: the margin as
  // it is now is stored with the approval, which covers it and any better one.
  async approveMargin(actor: Actor, quoteNumber: string, reason: string, expectedDataVersion: number): Promise<SalesQuoteItem> {
    if (!canApproveMargin(actor.role)) throw APIError.permissionDenied("only a manager can approve a margin below the floor");
    const why = reason.trim();
    if (why.length < MIN_APPROVAL_REASON || why.length > MAX_APPROVAL_REASON) {
      throw APIError.invalidArgument(`The reason must be ${MIN_APPROVAL_REASON} to ${MAX_APPROVAL_REASON} characters`);
    }
    const at = new Date();
    const [margins, people] = await Promise.all([this.marginsOf(actor.companyID, quoteNumber, at), companyPeople(actor)]);
    const ctx = contextOf(actor, at, people);
    const written = await salesQuoteRepository.withLockedQuote(actor.companyID, quoteNumber, async (quote, tx) => {
      if (quote.dataVersion !== expectedDataVersion) throw conflict();
      const margin = margins ? roadMargin(quote.data, margins) : null;
      if (!margin) throw APIError.failedPrecondition("This quote has no road margin to approve");
      if (!margin.belowFloor) throw APIError.failedPrecondition("The margin is above the floor; nothing to approve");
      // An unknown margin cannot be approved: the approval would cover nothing it could be compared with.
      if (margin.marginCzk === null) throw APIError.failedPrecondition(`The margin cannot be worked out: ${margin.problem}`);
      const approval: QuoteMarginApproval = {
        byUserId: actor.userID,
        byName: ctx.userEmail,
        at: at.toISOString(),
        reason: why,
        marginCzk: margin.marginCzk,
        marginPercent: margin.marginPercent,
        // What the quote is now: a change of customer, mode, containers, owner or validity ends it (D10).
        basis: approvalBasisOf(quote.data),
      };
      // A rep's question waiting about this margin is answered by the approval, in the same transaction.
      const pending = await quoteInquiryRepository.pendingOf(actor.companyID, quote.id, tx);
      // Approving one's own quote - or one's own question - is allowed, and the history says so (owner decision D9).
      const self = quote.ownerUserId === actor.userID || pending?.requestedById === actor.userID ? " (self-approval)" : "";
      const comment = `Margin approved: ${formatMargin(margin.marginCzk, margin.marginPercent)} - ${why}${self}`;
      if (pending) await marginInquiryService.closeByDirectApproval(actor, quote, pending, approval, tx);
      return salesQuoteRepository.writeLifecycle(tx, quote, {
        state: stateOf(quote),
        entries: [pricingEntry("margin_approval", comment, ctx)],
        document: { marginApproval: approval },
      });
    });
    if (!written) throw notFound();
    return this.item(written, people, actor, at);
  }

  // Sales asks the warehouse about the quote's pieces of 12.5 t or more (no handling rate): the
  // question waits on the Warehouse Managers page, and the quote cannot be sent until the
  // warehouse approves. One question at a time; a new one replaces an answered one. Written
  // without a new version of the document, so the editor the question was asked from goes on.
  async inquireWarehouse(actor: Actor, quoteNumber: string, request: WarehouseInquiryRequest): Promise<SalesQuoteItem> {
    const pieces = request.pieces;
    if (!Number.isInteger(pieces) || pieces < 1 || pieces > MAX_INQUIRY_PIECES) throw APIError.invalidArgument(`Colli must be a whole number from 1 to ${MAX_INQUIRY_PIECES}`);
    const grossWeightKg = request.grossWeightKg;
    if (!Number.isFinite(grossWeightKg) || grossWeightKg < 0) throw APIError.invalidArgument("The gross weight must be a number of kg");
    const note = (request.note ?? "").trim();
    if (note.length > MAX_INQUIRY_NOTE) throw APIError.invalidArgument(`The note is too long (at most ${MAX_INQUIRY_NOTE} characters)`);
    const at = new Date();
    const people = await companyPeople(actor);
    const ctx = contextOf(actor, at, people);
    const comment = `Warehouse asked about ${pieces} colli of 12.5 t or more${note ? ` - ${note}` : ""}`;
    const written = await salesQuoteRepository.withLockedQuote(actor.companyID, quoteNumber, async (quote, tx) => {
      requireEdit(actor, quote, people);
      if (pricingClosed(quote)) {
        throw APIError.failedPrecondition("A quote that was sent cannot ask the warehouse - revise it");
      }
      const askProblem = inquiryAskProblem(quote.data);
      if (askProblem) throw APIError.failedPrecondition(askProblem);
      const current = readInquiry(quote.data);
      if (current?.status === "pending") {
        const asker = shownInquiry(current, people.emails).requestedByName;
        throw APIError.failedPrecondition(`The warehouse was asked ${businessDay(new Date(current.requestedAt))} by ${asker || "a colleague"} - wait for its answer`);
      }
      const inquiry: QuoteWarehouseInquiry = {
        id: randomUUID(),
        status: "pending",
        pieces,
        grossWeightKg,
        note,
        requestedById: actor.userID,
        requestedByName: ctx.userEmail,
        requestedAt: at.toISOString(),
        decidedById: null,
        decidedByName: null,
        decidedAt: null,
        priceEurPerPiece: null,
        comment: "",
        answerSeenAt: null,
      };
      await quoteInquiryRepository.recordWarehouse(warehouseRow(quote, inquiry), tx);
      return salesQuoteRepository.writeLifecycle(tx, quote, { state: stateOf(quote), entries: [pricingEntry("warehouse_inquiry", comment, ctx)], serverKeys: { warehouseInquiry: inquiry } });
    });
    if (!written) throw notFound();
    await postInquiryToChat(actor, ctx, written.quoteNumber, comment);
    return this.item(written, people, actor, at);
  }

  // The warehouse's questions from Sales (the Warehouse Managers page): those waiting and
  // those answered in the last 30 days. Managers only.
  async listWarehouseInquiries(actor: Actor): Promise<QuoteWarehouseInquiryItem[]> {
    if (!canDecideQuoteInquiry(actor.role)) throw APIError.permissionDenied("only a warehouse manager answers the warehouse inquiries");
    const since = new Date(Date.now() - INQUIRY_HISTORY_DAYS * 86_400_000);
    const [rows, people] = await Promise.all([quoteInquiryRepository.listWarehouse(actor.companyID, since, INQUIRY_LIST_LIMIT), companyPeople(actor)]);
    return rows.map((r) => warehouseItem(r, people.emails)).filter((i): i is QuoteWarehouseInquiryItem => i !== null);
  }

  // A warehouse manager answers: approved with the extra handling per piece (EUR), or rejected
  // with a reason. The answer goes to the one who asked (the bell) and into the quote's history.
  async decideWarehouseInquiry(actor: Actor, quoteNumber: string, request: WarehouseInquiryDecision): Promise<QuoteWarehouseInquiryItem> {
    if (!canDecideQuoteInquiry(actor.role)) throw APIError.permissionDenied("only a warehouse manager answers the warehouse inquiries");
    const comment = (request.comment ?? "").trim();
    if (comment.length > MAX_INQUIRY_NOTE) throw APIError.invalidArgument(`The comment is too long (at most ${MAX_INQUIRY_NOTE} characters)`);
    let price: number | null = null;
    if (request.approve) {
      price = request.priceEurPerPiece ?? null;
      if (price === null || !Number.isFinite(price) || price < 0 || price > MAX_PRICE_PER_PIECE) {
        throw APIError.invalidArgument(`Give the extra handling per piece in EUR (0 to ${MAX_PRICE_PER_PIECE})`);
      }
      price = Math.round(price * 100) / 100;
    } else if (comment.length < MIN_REJECT_REASON) {
      throw APIError.invalidArgument("Say why the warehouse rejects the colli");
    }
    const at = new Date();
    const people = await companyPeople(actor);
    const ctx = contextOf(actor, at, people);
    // The answer as the quote's history says it; it goes to the quote's chat too.
    let line = "";
    const written = await salesQuoteRepository.withLockedQuote(actor.companyID, quoteNumber, async (quote, tx) => {
      const inquiry = readInquiry(quote.data);
      if (!inquiry || inquiry.id !== request.inquiryId) throw APIError.notFound("This inquiry is no longer on the quote");
      if (inquiry.status !== "pending") {
        const decider = shownInquiry(inquiry, people.emails).decidedByName;
        throw APIError.failedPrecondition(`This inquiry was already ${inquiry.status} by ${decider || "a manager"}`);
      }
      const decided: QuoteWarehouseInquiry = {
        ...inquiry,
        status: request.approve ? "approved" : "rejected",
        decidedById: actor.userID,
        decidedByName: ctx.userEmail,
        decidedAt: at.toISOString(),
        priceEurPerPiece: price,
        comment,
        answerSeenAt: null,
      };
      await quoteInquiryRepository.recordWarehouse(warehouseRow(quote, decided), tx);
      const what = `${inquiry.pieces} colli of 12.5 t or more`;
      line = request.approve ? `Warehouse approved ${what}: EUR ${price} per piece${comment ? ` - ${comment}` : ""}` : `Warehouse rejected ${what}: ${comment}`;
      // Approved on a quote still open for pricing: the fee goes to Pricing at once - a new version
      // of the document, and a margin approval given before no longer holds.
      if (request.approve && !pricingClosed(quote)) {
        return salesQuoteRepository.writeLifecycle(tx, quote, {
          state: stateOf(quote),
          entries: [pricingEntry("warehouse_inquiry", line, ctx)],
          serverKeys: { warehouseInquiry: decided },
          document: approvedPricing(quote.data, decided),
          drop: ["marginApproval"],
        });
      }
      return salesQuoteRepository.writeLifecycle(tx, quote, { state: stateOf(quote), entries: [pricingEntry("warehouse_inquiry", line, ctx)], serverKeys: { warehouseInquiry: decided } });
    });
    if (!written) throw notFound();
    await postInquiryToChat(actor, ctx, written.quoteNumber, line);
    return inquiryItem(written, people.emails)!;
  }

  // The answers to the signed-in user's own inquiries (the bell): not opened yet, and opened in the
  // last READ_ANSWER_KEEP_DAYS days (answerSeenAt says which).
  async myInquiryAnswers(actor: Actor): Promise<QuoteWarehouseInquiryItem[]> {
    const seenSince = new Date(Date.now() - READ_ANSWER_KEEP_DAYS * 86_400_000);
    const [rows, people] = await Promise.all([quoteInquiryRepository.warehouseAnswersFor(actor.companyID, actor.userID, seenSince, INQUIRY_LIST_LIMIT), companyPeople(actor)]);
    return rows.map((r) => warehouseItem(r, people.emails)).filter((i): i is QuoteWarehouseInquiryItem => i !== null);
  }

  // The one who asked opened the answer: it leaves the bell. Only theirs; nothing else changes.
  async markInquiryAnswerSeen(actor: Actor, quoteNumber: string, inquiryId: string): Promise<void> {
    const at = new Date();
    const written = await salesQuoteRepository.withLockedQuote(actor.companyID, quoteNumber, async (quote, tx) => {
      const inquiry = readInquiry(quote.data);
      // An answer the quote no longer holds - a newer question replaced it - is still in the bell: its row is marked.
      if (isUuid(inquiryId) && inquiry?.id !== inquiryId) {
        await quoteInquiryRepository.markWarehouseSeen(actor.companyID, inquiryId, actor.userID, at, tx);
        return quote;
      }
      if (!inquiry || inquiry.id !== inquiryId || inquiry.requestedById !== actor.userID || inquiry.status === "pending" || inquiry.answerSeenAt) return quote;
      const seen = { ...inquiry, answerSeenAt: at.toISOString() };
      await quoteInquiryRepository.recordWarehouse(warehouseRow(quote, seen), tx);
      return salesQuoteRepository.writeLifecycle(tx, quote, { state: stateOf(quote), entries: [], serverKeys: { warehouseInquiry: seen } });
    });
    if (!written) throw notFound();
  }

  // A new "Valid until" date, or none.
  async setValidity(actor: Actor, quoteNumber: string, validUntil: string | null): Promise<SalesQuoteItem> {
    const at = new Date();
    const people = await companyPeople(actor);
    const ctx = contextOf(actor, at, people);
    const written = await salesQuoteRepository.withLockedQuote(actor.companyID, quoteNumber, async (quote, tx) => {
      requireEdit(actor, quote, people);
      const change = ruled(() => applyValidity(stateOf(quote), validUntil, ctx, { wonRevision: isWonRevision(quote.status, quote.data) }));
      if (!change.changed) return quote;
      return salesQuoteRepository.writeLifecycle(tx, quote, { state: change.state, entries: change.entry ? [change.entry] : [] });
    });
    if (!written) throw notFound();
    return this.item(written, people, actor, at);
  }

  // A contact with the customer that somebody records: the three days until the next follow-up
  // is due start again, and the history says who followed up and when. A lifecycle write like
  // the others - the document keeps its version, an open editor is not disturbed.
  async followUp(actor: Actor, quoteNumber: string, note?: string): Promise<SalesQuoteItem> {
    const at = new Date();
    const people = await companyPeople(actor);
    const ctx = contextOf(actor, at, people);
    const written = await salesQuoteRepository.withLockedQuote(actor.companyID, quoteNumber, async (quote, tx) => {
      requireEdit(actor, quote, people);
      const { state, entry } = ruled(() => applyFollowUp(stateOf(quote), note, ctx));
      return salesQuoteRepository.writeLifecycle(tx, quote, { state, entries: [entry] });
    });
    if (!written) throw notFound();
    return this.item(written, people, actor, at);
  }

  // What the shipments service reports about quotes: for each reference EVERY live shipment that
  // names it. The quote is brought in step - link, history, and Won when one of the shipments
  // was created from it (applyShipmentLinks) - under the same lock and by the same write as any
  // other lifecycle action, each quote in a transaction of its own. A reference that is not a
  // live sales quote is answered as not found. `automatic`: a repair nobody asked for.
  async syncShipments(actor: Actor, items: QuoteShipmentsItem[], automatic = false): Promise<QuoteShipmentsResult[]> {
    if (items.length > MAX_SHIPMENT_SYNC_ITEMS) {
      throw APIError.invalidArgument(`at most ${MAX_SHIPMENT_SYNC_ITEMS} quotes can be synced in one call`);
    }
    for (const item of items) {
      for (const shipment of item.shipments) idOf(shipment.id, "a shipment must be named by its id");
    }
    const at = new Date();
    // A repair is recorded as the system's: nobody is looked up for it.
    const ctx = contextOf(actor, at, automatic ? peopleOf([]) : await companyPeople(actor));
    // A quote a shipment was created from becomes Won here, and a Won quote is a sent one: it
    // keeps the rates stored when it was sent, or gets today's (read before any lock).
    const today = items.some((item) => item.wonByShipmentId) ? await tryTodaysFx() : undefined;
    const results: QuoteShipmentsResult[] = [];
    for (const item of items) {
      const synced = await salesQuoteRepository.withLockedQuote(actor.companyID, item.quoteNumber, async (quote, tx) => {
        const change = applyShipmentLinks(
          stateOf(quote),
          isPlainObject(quote.data) ? quote.data.timeline : undefined,
          item.shipments,
          { wonByShipmentId: item.wonByShipmentId, automatic },
          ctx,
        );
        if (change.changed) {
          // Won: the rates of a sent quote. Back to a draft status (its shipment went): priced live
          // again, so the rates of the Won moment are dropped, as on every other way back to a draft.
          const document = change.becameWon
            ? fxToStore("won", quote.data, today)
            : change.revertedTo && !mayStampFx(change.revertedTo)
              ? fxWriteFor(change.revertedTo, quote.data, undefined)
              : undefined;
          await salesQuoteRepository.writeLifecycle(tx, quote, { state: change.state, entries: change.entries, document });
        }
        return { ...change, customerId: quote.customerId };
      });
      if (synced?.becameWon) await activateCustomer(actor.companyID, synced.customerId);
      results.push({
        quoteNumber: item.quoteNumber,
        found: synced !== null,
        shipmentId: synced?.state.shipmentId ?? null,
        shipmentJobNumber: synced?.state.shipmentJobNumber ?? null,
        status: synced ? effectiveStatus(synced.state.status, synced.state.validUntil, ctx.today) : null,
        becameWon: synced?.becameWon ?? false,
        revertedTo: synced?.revertedTo ?? null,
        note: synced?.note ?? null,
      });
    }
    return results;
  }

  // Which shipment each of the company's quotes is linked to, for the shipments service to
  // compare with the shipments that name a quote. A quote older code left without columns has
  // no link and is not missed here.
  // Open quotes (not won or lost) road-priced with one of these trucking tariff versions, for the
  // tariff diff in Trucking. Quotes older code left without columns are adopted first.
  async countByTariffVersions(companyId: string, versionIds: string[]): Promise<number> {
    const ids = versionIds.filter((id) => typeof id === "string" && id.length > 0 && id.length <= 64).slice(0, 500);
    if (!ids.length) return 0;
    await salesQuoteRepository.adoptPending(companyId);
    return salesQuoteRepository.countOpenByTariffVersions(companyId, ids);
  }

  async shipmentLinks(companyId: string): Promise<{ quoteNumber: string; shipmentId: string }[]> {
    return salesQuoteRepository.shipmentLinks(companyId);
  }

  // How many of the customer's quotes are still in play today, asked by the Customer Database before
  // a delete. Quotes older code left without columns are adopted first: the count reads the columns.
  async openCountOfCustomer(companyId: string, customerId: string): Promise<number> {
    if (!isUuid(customerId)) return 0;
    await salesQuoteRepository.adoptPending(companyId);
    return salesQuoteRepository.countOpenOfCustomer(companyId, customerId, businessDay(new Date()));
  }

  // What the company's quotes say about its customers, for the pipeline of the sales service:
  // for each customer whether a quote went out and when, and the quotes that are still open -
  // judged today, so an expired one is not among them - with what their value is worked out
  // from. Quotes older code left without columns are adopted first: the facts are read from the
  // columns.
  async customerFacts(companyId: string): Promise<{ customers: CustomerQuoteFacts[]; openQuotes: CustomerOpenQuote[]; quotesWithoutCustomer: number }> {
    await salesQuoteRepository.adoptPending(companyId);
    const [facts, openQuotes] = await Promise.all([
      salesQuoteRepository.customerFacts(companyId),
      salesQuoteRepository.openCustomerQuotes(companyId, businessDay(new Date())),
    ]);
    return {
      customers: facts.customers.map((customer) => ({
        customerId: customer.customerId,
        hasSentQuote: customer.sentQuotes > 0,
        sentQuotes: customer.sentQuotes,
        firstSentAt: customer.firstSentAt?.toISOString() ?? null,
        firstSentAtKnown: customer.firstSentAtKnown,
        sentQuotesWithoutDate: customer.sentQuotesWithoutDate,
        lastActivityAt: customer.lastActivityAt.toISOString(),
      })),
      openQuotes,
      quotesWithoutCustomer: facts.quotesWithoutCustomer,
    };
  }

  // A new owner - one of the company's users - or nobody. Who may do that is the policy's call.
  // Naming the owner the quote already has changes nothing and says so.
  async setOwner(actor: Actor, quoteNumber: string, ownerUserId: string | null): Promise<{ quote: SalesQuoteItem; changed: boolean }> {
    const at = new Date();
    // Read here and not through companyPeople(), which answers "nobody" when the users cannot be
    // read: an owner can only be chosen from users that were (a superadmin working as the company is
    // none of them; their own e-mail only stamps the change).
    const users = await companyUsers();
    const owner = ownerUserId === null ? null : users.find((u) => u.id === ownerUserId);
    if (owner === undefined) throw APIError.invalidArgument("not a user of this company");
    // A warehouse account works on the floor only and is never anybody's person: not offered by the
    // web, refused here as requireUserEmail refuses it everywhere else (SAL#18).
    if (owner?.role === WAREHOUSE_ROLE) {
      throw APIError.invalidArgument(`${owner.displayName || owner.email} has a warehouse account, which works in the warehouse only - pick another user of the company`);
    }
    const people = await withCaller(peopleOf(users), actor);
    const ctx = contextOf(actor, at, people);
    const result = await salesQuoteRepository.withLockedQuote(actor.companyID, quoteNumber, async (quote, tx) => {
      const state = stateOf(quote);
      // An owner text nobody compared with the users yet may name a colleague: the quote is
      // judged as theirs, so it cannot be taken in the gap before the matching has run.
      const currentOwner = ownerOf(quote, users);
      if (!canSetOwner(actor, { ownerUserId: currentOwner }, ownerUserId)) {
        throw APIError.permissionDenied("only a manager can reassign this quote");
      }
      // The owner is recorded by e-mail, as a person picked anywhere is.
      const change = ruled(() => applyOwner(state, owner && { userId: owner.id, email: owner.email }, ctx, { wonRevision: isWonRevision(quote.status, quote.data), handOver: canManageSales(actor.role) || currentOwner === null }));
      if (!change.changed) return { quote, changed: false };
      const approval = pricingClosed(quote) ? approvalWithOwner(quote.data, change.state.ownerLabel) : null;
      const written = await salesQuoteRepository.writeLifecycle(tx, quote, {
        state: change.state,
        entries: [change.entry],
        ...(approval ? { serverKeys: { marginApproval: approval } } : {}),
      });
      return { quote: written, changed: true };
    });
    if (!result) throw notFound();
    return { quote: await this.item(result.quote, people, actor, at), changed: result.changed };
  }

  // Deletes a quote: it is gone from Sales for everybody, while its row and history stay - who
  // deleted it and when is the last line - and its reference is never given out again. Who may
  // is the policy's call, made on the quote as locked: only a Draft that never went out, that no
  // shipment or trucking job names, that is not the revision of a Replaced quote and that no
  // variant or revision follows on from (the original offer stays as its record). Its
  // attachments go in the same transaction.
  async delete(actor: Actor, quoteNumber: string): Promise<void> {
    const at = new Date();
    // What the quote is says no to most deletes - it went to the customer, a shipment is linked,
    // the user may not: told first, in those words, without asking other services.
    const before = await salesQuoteRepository.loadSales(actor.companyID, quoteNumber);
    if (!before) throw notFound();
    refuseDelete(actor, before, at, null, null);
    // A shipment that names the quote in its Sales Number blocks the delete even when the quote's
    // own link is empty (a call that should have set it failed), and so does a trucking job that
    // names it. Asked before the lock: other services are not called while the row is held.
    const [{ shipments: naming }, { consignments }] = await Promise.all([
      shipments._internalShipmentsNamingQuote({ reference: quoteNumber }),
      trucking._internalTruckingNamingQuote({ reference: quoteNumber }),
    ]);
    if (naming.length > 0) {
      throw APIError.failedPrecondition(
        `shipment ${naming.map((s) => s.jobNumber).join(", ")} names this quote in its Sales Reference - change that first`,
      );
    }
    if (consignments.length > 0) {
      throw APIError.failedPrecondition(`trucking job ${consignments.join(", ")} names this quote - mark the quote Lost instead`);
    }
    const ctx = contextOf(actor, at, await companyPeople(actor));
    const deleted = await salesQuoteRepository.withLockedQuote(actor.companyID, quoteNumber, async (quote, tx) => {
      // Judged again on the quote as locked: it may have changed since it was read above. Only a
      // Draft can be the revision that matters here: anything else is refused by its status.
      // The original offer of a variant or revision stays as the record of what was offered.
      const draft = stateOf(quote).status === "draft";
      const replaces = draft ? await salesQuoteRepository.liveReplacedBy(quote.companyId, quote.quoteNumber, tx) : null;
      const followedBy = draft ? ((await salesQuoteRepository.liveFollowUps(quote.companyId, [quote.quoteNumber], tx)).get(quote.quoteNumber) ?? null) : null;
      refuseDelete(actor, quote, at, replaces, followedBy);
      const state = stateOf(quote);
      await salesQuoteRepository.writeLifecycle(tx, quote, { state, entries: [deletionEntry(ctx)], deleted: { by: actor.userID, at } });
      await quoteAttachmentRepository.deleteForQuote(tx, quote.quoteNumber, quote.companyId, at);
      // A question waiting on it could never be answered: it is withdrawn with it.
      await quoteInquiryRepository.withdrawOpenOf(quote.companyId, quote.id, actor.userID, at, tx);
      return true;
    });
    if (!deleted) throw notFound();
  }
}

export const salesQuoteService = new SalesQuoteService();
