import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { invoicing } from "~encore/clients";
import { businessDay, isRealYmd } from "../../../lib/businessDate";
import { companyUsers, userEmailOf } from "../../../lib/companyUsers";
import { iso } from "../../../lib/db/serialize";
import type { Actor } from "../../../lib/rbac";
import { isUuid } from "../../../lib/uuid";
import { dayOffWord } from "../../../lib/workingDays";
import type { Tx } from "../db/db";
import type {
  AnyClaimStatus,
  ClaimChangeInput,
  ClaimKind,
  CostClaimFact,
  ShipmentClaimView,
  ShipmentClaimsAnswer,
  TruckingClaimInput,
  TruckingClaimState,
} from "../interfaces/interfaces";
import { isUniqueViolation } from "../../../lib/db/errors";
import {
  ANY_CLAIM_STATUSES,
  CLAIM_HISTORY,
  cargoClaimColumns,
  cargoStateProblem,
  claimChangeWords,
  claimStatusWords,
  claimSummary,
  claimWords,
  fillsCargoFields,
  INSURER_DAY_IN_FUTURE,
  isOpenClaim,
  NOTICE_IN_FUTURE,
  statusProblem,
  type CargoClaimInput,
} from "../lib/cargoClaim";
import { claimCarrierOf, claimDeadlines, NO_DEADLINES, TIME_LIMITS_OFF, type ClaimCarrier, type ClaimDeadlines, type ClaimTimeLimits } from "../lib/claimTimeLimits";
import { changesClaimDecision, closingStamps, costClaimColumns, isClosedStatus, TRUCKING_CLAIM_REFUSAL, type CostClaimInput } from "../lib/costClaim";
import { lateNoticeOpen } from "../lib/managersCockpitClaims";
import { isDetailsManager } from "../lib/shipmentEditRule";
import { shipmentAuditRepository } from "../repositories/shipmentAudit.repository";
import { shipmentClaimRepository, type ClaimFields } from "../repositories/shipmentClaim.repository";
import { shipmentRepository } from "../repositories/shipment.repository";
import type { ShipmentClaimRecord } from "../schemas/shipmentClaim.schema";
import type { ShipmentRecord } from "../schemas/shipment.schema";
import { claimTimeLimitsService } from "./claimTimeLimits.service";
import { companyHolidays } from "./companyHolidays";
import { shipmentService } from "./shipment.service";

// A shipment's claims (Council Outlay 11, D20, D21): on the shipment itself (cargo) - with a life of
// its own, an owner, amounts and the days the carrier and the insurer were told - and on a
// supplier's costs, tied to the supplier invoice Accounts Payable holds while the claim is open.
//
// Doors (D20): a claim on the shipment (cargo) is added and changed by the job's Handled By, its
// Holiday Cover or a manager (as the job's details are: a job nobody is named on is open to anyone -
// lib/shipmentEditRule); its named owner - a claims clerk not on the job, say - changes that one
// claim too (K23), but adds none and deletes none. A claim on costs stays open to every user of the company (D15: Accounts
// Payable's "Raise claim" calls this same endpoint as the clerk) - but a claim against a haulier raised in Trucking is a
// manager's decision there, so its status, amount and currency are a manager's to change here (Test Council S7-02).
// Either kind is deleted by a manager only. Its creation, every change of it (its status and its
// owner on a line each, everything else one save changed on one more) and its deletion are written
// into the job's history, in the same turn as the claim and the job's Claim field (Yes while an OPEN claim stands), which is written into the history too when it changes.

const CARGO_STATES = ["Damaged", "Incomplete", "Undamaged", "Lost"];

/** At most this many ids of each kind in one ask for cost claims (the endpoint caps it too). */
export const COST_CLAIMS_MAX_IDS = 2000;

export const CLAIM_EDIT_REFUSAL = "Only the user in this shipment's Handled By or Holiday Cover, or a manager, can add or change its claims";
export const CLAIM_DELETE_REFUSAL = "Only a manager can delete a claim";
export const COST_ONLY_REFUSAL = "Only a claim on costs has a supplier invoice";
export const CARGO_ONLY_REFUSAL = "Only a claim on the shipment has an owner, an insurer's notice or a settled amount";
export const OWNER_NOT_A_USER = "The owner must be an active user of the company";
export const SUPPLIER_INVOICE_UNKNOWN = "The supplier invoice is not one of your company's: pick it from the list";
export const SUPPLIER_INVOICES_NOT_KNOWN = "The supplier invoices could not be read just now, so the one picked can't be checked: try again in a moment";
export const OWNERS_NOT_KNOWN = "The company's users could not be read just now, so the owner can't be checked: try again in a moment";
export const CLAIM_CHANGED_MEANWHILE = "This claim was changed meanwhile: open it again and save once more";

/** A claim as the Claim tab shows it, with its deadlines (cargo, while the time limits are on). */
export function claimView(r: ShipmentClaimRecord, deadlines = NO_DEADLINES): ShipmentClaimView {
  const cargo = r.kind === "cargo";
  return {
    id: r.id,
    shipmentId: r.shipmentId,
    kind: r.kind,
    cargoState: r.cargoState,
    note: r.note,
    supplier: r.supplier,
    invoiceNumber: r.invoiceNumber,
    reason: r.reason,
    amount: r.amount,
    noticeDate: r.noticeDate,
    createdAt: iso(r.createdAt),
    updatedAt: iso(r.updatedAt),
    supplierInvoiceId: r.supplierInvoiceId,
    claimAmount: r.claimAmount,
    claimCurrency: r.claimCurrency,
    status: r.status,
    isOpen: isOpenClaim(r.kind, r.status),
    closedAt: r.closedAt ? iso(r.closedAt) : null,
    closedBy: r.closedBy,
    ownerUserId: r.ownerUserId,
    ownerName: r.ownerName,
    insurerNotifiedOn: r.insurerNotifiedOn,
    lateNoticeOpen: cargo && isOpenClaim(r.kind, r.status) && lateNoticeOpen(r, deadlines.noticeBy),
    lateNoticeConfirmed: r.lateNoticeConfirmedAt ? { at: iso(r.lateNoticeConfirmedAt), by: r.lateNoticeConfirmedBy } : null,
    settledAmount: r.settledAmount,
    settledCurrency: r.settledCurrency,
    deadlineFrom: cargo ? deadlines.from : null,
    noticeDeadline: cargo ? deadlines.noticeBy : null,
    suitDeadline: cargo ? deadlines.suitBy : null,
    truckingExceptionId: r.truckingExceptionId ?? null,
    truckingCargoExceptionId: r.truckingCargoExceptionId ?? null,
  };
}

/**
 * What the deadlines' days are when they are no working days ("Sunday", "public holiday"): said beside the date, which
 * stays the calendar day the law counts. The company's own days off are read around the deadline itself, which can be
 * a year ahead - and only when neither a weekend nor the statutory holidays answer already.
 */
async function deadlineDaysOff(companyId: string, deadlines: ClaimDeadlines): Promise<Pick<ShipmentClaimView, "noticeDeadlineOff" | "suitDeadlineOff">> {
  const wordOf = async (day: string | null) => (day ? (dayOffWord(day) ?? dayOffWord(day, (await companyHolidays(companyId, day)) ?? [])) : null);
  const [notice, suit] = await Promise.all([wordOf(deadlines.noticeBy), wordOf(deadlines.suitBy)]);
  return { ...(notice ? { noticeDeadlineOff: notice } : {}), ...(suit ? { suitDeadlineOff: suit } : {}) };
}

/** What a damage or shortage recorded in Trucking opens on its job (Owl Council 3, S5). */
export interface TruckingCargoClaimInput {
  truckingExceptionId: string;
  shipmentId: string;
  /** Damaged (a damage) | Incomplete (a shortage) */
  cargoState: string;
  note: string;
}
export const TRUCKING_CARGO_STATES = ["Damaged", "Incomplete"];

/** At most this many Trucking exceptions in one ask for their claims' states (the endpoint caps it too). */
export const TRUCKING_CLAIMS_MAX_IDS = 2000;
const MAX_CLAIM_TEXT = 2000;

/** The claim Trucking files, checked: ids, a positive amount and a currency code. */
function truckingClaimValues(input: TruckingClaimInput) {
  for (const [what, id] of [["exception", input.truckingExceptionId], ["shipment", input.shipmentId], ["haulier", input.haulierCustomerId]] as const) {
    if (!isUuid(id)) throw APIError.invalidArgument(`The ${what} must be given by its id`);
  }
  if (typeof input.amount !== "number" || !Number.isFinite(input.amount) || input.amount <= 0 || input.amount >= 1e12) {
    throw APIError.invalidArgument("The amount claimed must be a number above 0");
  }
  const currency = (input.currency ?? "").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw APIError.invalidArgument("The currency must be a 3-letter code");
  const amount = (Math.round(input.amount * 100) / 100).toFixed(2);
  return {
    kind: "cost" as const,
    supplier: (input.supplier ?? "").trim().slice(0, 300),
    reason: (input.reason ?? "").trim().slice(0, MAX_CLAIM_TEXT),
    // No invoice number: Accounts Payable ties a claim to a supplier invoice by its number on the job, and
    // the haulier's invoices are Trucking's, never Accounts Payable's.
    invoiceNumber: "",
    amount: `${amount} ${currency}`,
    claimAmount: amount,
    claimCurrency: currency,
    status: "open" as const,
    truckingExceptionId: input.truckingExceptionId.toLowerCase(),
    haulierCustomerId: input.haulierCustomerId.toLowerCase(),
  };
}

const truckingState = (r: ShipmentClaimRecord): TruckingClaimState => ({
  truckingExceptionId: r.truckingExceptionId!,
  claimId: r.id,
  shipmentId: r.shipmentId,
  status: r.status,
  claimAmount: r.claimAmount === null || r.claimAmount === undefined || r.claimAmount === "" ? null : Number(r.claimAmount),
  claimCurrency: r.claimCurrency,
  deleted: !!r.deletedAt,
  decisionByUserId: r.decisionByUserId ?? null,
});

const fact = (r: ShipmentClaimRecord): CostClaimFact => ({
  id: r.id,
  shipmentId: r.shipmentId,
  supplierInvoiceId: r.supplierInvoiceId,
  supplier: r.supplier,
  invoiceNumber: r.invoiceNumber,
  reason: r.reason,
  amount: r.amount,
  claimAmount: r.claimAmount,
  claimCurrency: r.claimCurrency,
  status: r.status,
  noticeDate: r.noticeDate,
  createdAt: iso(r.createdAt),
});

/** The input in its four parts: the free text (as stored: a date column takes no empty text), the cost fields, the cargo fields, the owner. */
function split({ supplierInvoiceId, claimAmount, claimCurrency, status, noticeDate, ownerUserId, insurerNotifiedOn, settledAmount, settledCurrency, ...text }: ClaimChangeInput) {
  return {
    text: (noticeDate === undefined ? text : { ...text, noticeDate: noticeDate || null }) as ClaimFields,
    cost: { supplierInvoiceId, claimAmount, claimCurrency } satisfies CostClaimInput,
    cargo: { insurerNotifiedOn, settledAmount, settledCurrency } satisfies CargoClaimInput,
    status,
    ownerUserId,
  };
}

const defined = <T extends object>(o: T): Partial<T> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;

/** What a claim of any kind may be sent, checked before anything is read: bad values are refused whatever the claim is. */
function checked(input: ClaimChangeInput): ReturnType<typeof split> & { columns: ClaimFields } {
  if (input.cargoState && !CARGO_STATES.includes(input.cargoState)) {
    throw APIError.invalidArgument(`Cargo state must be one of: ${CARGO_STATES.join(", ")}`);
  }
  if (input.noticeDate && !isRealYmd(input.noticeDate)) throw APIError.invalidArgument("The notice date must be a day as YYYY-MM-DD");
  const parts = split(input);
  if (parts.status !== undefined && !(ANY_CLAIM_STATUSES as readonly string[]).includes(parts.status)) {
    throw APIError.invalidArgument(`The claim status must be one of: ${ANY_CLAIM_STATUSES.join(", ")}`);
  }
  if (parts.ownerUserId && !isUuid(parts.ownerUserId)) throw APIError.invalidArgument("The owner must be given by their user id");
  const cost = costClaimColumns(parts.cost);
  if ("problem" in cost) throw APIError.invalidArgument(cost.problem);
  const cargo = cargoClaimColumns(parts.cargo);
  if ("problem" in cargo) throw APIError.invalidArgument(cargo.problem);
  return { ...parts, columns: { ...defined(cost.columns), ...defined(cargo.columns) } };
}

/** The fields of the one kind refused on the other, and the status checked against the kind's own. */
function checkKind(kind: ClaimKind, parts: ReturnType<typeof split>): void {
  if (parts.status !== undefined) {
    const problem = statusProblem(kind, parts.status);
    if (problem) throw APIError.invalidArgument(problem);
  }
  if (kind === "cargo" && (parts.cost.supplierInvoiceId ?? "").trim()) throw APIError.invalidArgument(COST_ONLY_REFUSAL);
  if (kind === "cost" && fillsCargoFields({ ...parts.cargo, ownerUserId: parts.ownerUserId })) throw APIError.invalidArgument(CARGO_ONLY_REFUSAL);
}

/**
 * The supplier invoice a claim on costs names is a live one of the company, not just any id of the right form
 * (SHP-2375). Only a newly named one is asked about: one the claim names already stays named even when it is gone
 * (merged on linking a supplier), so its other fields can still be saved.
 */
async function assertSupplierInvoice(companyId: string, supplierInvoiceId: string | null | undefined, named?: string | null): Promise<void> {
  if (!supplierInvoiceId || supplierInvoiceId === (named ?? "").toLowerCase()) return;
  let live: string[];
  try {
    ({ ids: live } = await invoicing._internalLiveSupplierInvoices({ ids: [supplierInvoiceId] }));
  } catch (err) {
    log.warn(err, "whether the supplier invoice of a claim is the company's could not be read", { companyId });
    throw APIError.unavailable(SUPPLIER_INVOICES_NOT_KNOWN);
  }
  if (!live.includes(supplierInvoiceId)) throw APIError.invalidArgument(SUPPLIER_INVOICE_UNKNOWN);
}

/** The owner a cargo claim is given: an active user of the company by id ("" for nobody), kept with their e-mail. */
async function ownerOf(ownerUserId: string): Promise<Pick<ClaimFields, "ownerUserId" | "ownerName">> {
  const id = ownerUserId.trim().toLowerCase();
  if (!id) return { ownerUserId: null, ownerName: "" };
  let users: Awaited<ReturnType<typeof companyUsers>>;
  try {
    users = await companyUsers();
  } catch {
    throw APIError.unavailable(OWNERS_NOT_KNOWN);
  }
  const user = users.find((u) => u.id.toLowerCase() === id);
  if (!user) throw APIError.invalidArgument(OWNER_NOT_A_USER);
  return { ownerUserId: user.id, ownerName: user.email };
}

/** The closing stamps for a move from `previous` to `next`; who closes is looked up only when it closes. */
async function stampsFor(next: AnyClaimStatus | undefined, previous: AnyClaimStatus, userId: string): Promise<ClaimFields> {
  if (next === undefined) return {};
  const by = isClosedStatus(next) && next !== previous ? await userEmailOf(userId) : "";
  return closingStamps(next, previous, by, new Date()) ?? {};
}

/**
 * The supplier invoices the job's open claims on costs hold by their number alone, by claim: Accounts Payable holds the
 * payment so too, and the tab said nothing. Invoicing not reached: the tab opens without it.
 */
async function heldByNumber(shipment: ShipmentRecord, rows: readonly ShipmentClaimRecord[]): Promise<Map<string, string>> {
  const claims = rows
    .filter((r) => r.kind === "cost" && r.status === "open" && !r.supplierInvoiceId && r.invoiceNumber.trim())
    .map((r) => ({ id: r.id, invoiceNumber: r.invoiceNumber, createdAt: iso(r.createdAt) }));
  if (!claims.length) return new Map();
  try {
    const { held } = await invoicing._internalSupplierInvoicesClaimed({ shipmentId: shipment.id, ...(shipment.masterJobId ? { masterJobId: shipment.masterJobId } : {}), claims });
    return new Map(held.map((h) => [h.claimId, h.supplierInvoiceId]));
  } catch (err) {
    log.warn(err, "claims: the supplier invoices held by number could not be read", { shipmentId: shipment.id });
    return new Map();
  }
}

/** A live shipment of the company, or not found. */
async function liveShipment(shipmentId: string, companyId: string): Promise<ShipmentRecord> {
  const shipment = isUuid(shipmentId) ? await shipmentRepository.getByIdForCompany(shipmentId, companyId) : null;
  if (!shipment) throw APIError.notFound("Shipment not found");
  return shipment;
}

/**
 * Whether the user is the named owner of this cargo claim (K23): a user of the company who looks after
 * this one claim - a claims clerk who is not on the job - may change it, though not the job's other
 * claims, nor add one, nor delete it.
 */
export const ownsClaim = (claim: Pick<ShipmentClaimRecord, "kind" | "ownerUserId">, userId: string): boolean =>
  claim.kind === "cargo" && !!claim.ownerUserId && !!userId && claim.ownerUserId.toLowerCase() === userId.toLowerCase();

/**
 * The door of a claim of this kind: a cargo claim the job's people's or a manager's - and, to change
 * one that stands (`claim`), its named owner's too (K23) -, a claim on costs anyone's (D15).
 */
async function assertMayEdit(kind: ClaimKind, shipment: ShipmentRecord, actor: Actor, claim?: Pick<ShipmentClaimRecord, "kind" | "ownerUserId">): Promise<void> {
  if (kind !== "cargo") return;
  if (claim && ownsClaim(claim, actor.userID)) return;
  if (!(await shipmentService.mayChangeDetails(shipment, actor.userID, actor.role))) throw APIError.permissionDenied(CLAIM_EDIT_REFUSAL);
}

/**
 * The company's time limits for the answer of a write, read before its turn: a claim that is saved
 * never answers an error. A read that fails gives the answer no deadlines (as if they were off);
 * the Claim tab reads them again with the list.
 */
const limitsForAnswer = (companyId: string): Promise<ClaimTimeLimits> => claimTimeLimitsService.of(companyId).catch(() => TIME_LIMITS_OFF);

/** Neither the carrier nor the insurer of a cargo claim can have been told on a day to come; a day stored so before stays saveable. */
function checkNoticeDays(kind: ClaimKind, sent: Pick<ClaimFields, "noticeDate" | "insurerNotifiedOn">, stored?: Pick<ShipmentClaimRecord, "noticeDate" | "insurerNotifiedOn">): void {
  if (kind !== "cargo") return;
  const today = businessDay(new Date());
  if (sent.noticeDate && sent.noticeDate !== stored?.noticeDate && sent.noticeDate > today) throw APIError.invalidArgument(NOTICE_IN_FUTURE);
  if (sent.insurerNotifiedOn && sent.insurerNotifiedOn !== stored?.insurerNotifiedOn && sent.insurerNotifiedOn > today) throw APIError.invalidArgument(INSURER_DAY_IN_FUTURE);
}

/** A cargo claim's state after a write: what its status asks for is checked on it. */
function checkCargoState(after: Pick<ShipmentClaimRecord, "status" | "noticeDate" | "insurerNotifiedOn" | "settledAmount" | "settledCurrency">, who: ClaimCarrier): void {
  const problem = cargoStateProblem(after, who);
  if (problem) throw APIError.invalidArgument(problem);
}

/** The job's history lines of one write. */
type Line = { field: string; oldValue: string | null; newValue: string | null };

/** Writes the lines, keeps the job's Claim field in step and writes its change too - all in the turn `tx`. */
async function recordAndSync(tx: Tx, actor: Actor, shipmentId: string, lines: readonly Line[]): Promise<void> {
  const flag = await shipmentClaimRepository.syncShipmentFlag(shipmentId, actor.companyID, tx);
  const all = flag && flag.before !== flag.after ? [...lines, { field: CLAIM_HISTORY.flag, oldValue: flag.before, newValue: flag.after }] : lines;
  for (const line of all) await shipmentAuditRepository.create({ companyId: actor.companyID, shipmentId, userId: actor.userID, ...line }, tx);
}

const statusLine = (claim: Parameters<typeof claimWords>[0], before: AnyClaimStatus, after: AnyClaimStatus, who: ClaimCarrier): Line => ({
  field: CLAIM_HISTORY.status,
  oldValue: `${claimWords(claim)}: ${claimStatusWords(before, who)}`,
  newValue: `${claimWords(claim)}: ${claimStatusWords(after, who)}`,
});

/**
 * The history line of a late notice a manager confirmed (Owl Council 4, K26). `lateHere`: late by the job's own deadline;
 * otherwise it is confirmed for Trucking's, which the job does not know - said so, not as a notice that was late here.
 */
function lateNoticeConfirmedWords(claim: string, c: Pick<ShipmentClaimRecord, "noticeDate" | "insurerNotifiedOn">, noticeBy: string | null, lateHere: boolean): string {
  const insurer = `the insurer knows since ${c.insurerNotifiedOn}`;
  if (lateHere) return `${claim}: notified ${c.noticeDate}${noticeBy ? `, deadline ${noticeBy}` : ""}; ${insurer}`;
  return `${claim}: notified ${c.noticeDate}${noticeBy ? `, in time by the job's deadline ${noticeBy}` : ""}; confirmed for Trucking's notice deadline, counted from each consignment's own delivery; ${insurer}`;
}

class ClaimService {
  /** The job's deadlines for its cargo claims, while the time limits are on. */
  private deadlines(shipment: ShipmentRecord, limits: ClaimTimeLimits) {
    return claimDeadlines(shipment, limits);
  }

  async list(actor: Actor, shipmentId: string): Promise<ShipmentClaimsAnswer> {
    const shipment = await liveShipment(shipmentId, actor.companyID);
    const [rows, limits, mayEdit] = await Promise.all([
      shipmentClaimRepository.listByShipmentId(shipmentId, actor.companyID),
      claimTimeLimitsService.of(actor.companyID),
      shipmentService.mayChangeDetails(shipment, actor.userID, actor.role),
    ]);
    const deadlines = this.deadlines(shipment, limits);
    // The deadlines are said of the open cargo claims only.
    const [held, daysOff] = await Promise.all([
      heldByNumber(shipment, rows),
      rows.some((r) => r.kind === "cargo" && isOpenClaim(r.kind, r.status)) ? deadlineDaysOff(actor.companyID, deadlines) : {},
    ]);
    return {
      claims: rows.map((r) => ({ ...claimView(r, deadlines), ...(r.kind === "cargo" ? daysOff : {}), ...(held.has(r.id) ? { heldInvoiceId: held.get(r.id)! } : {}) })),
      timeLimitsOn: limits.enabled,
      mayEdit,
      mayEditCost: true,
      mayDecideTruckingClaims: isDetailsManager(actor.role),
      // K23: who may not change the job's cargo claims may still change those they own.
      ownedClaimIds: mayEdit ? [] : rows.filter((r) => ownsClaim(r, actor.userID)).map((r) => r.id),
      mayDelete: isDetailsManager(actor.role),
    };
  }

  async create(actor: Actor, shipmentId: string, kind: ClaimKind, input: ClaimChangeInput): Promise<ShipmentClaimView> {
    const parts = checked(input);
    checkKind(kind, parts);
    checkNoticeDays(kind, { ...parts.text, ...parts.columns });
    // A claim can only be raised on one of the company's own live shipments; a cargo claim by the job's people or a manager.
    const shipment = await liveShipment(shipmentId, actor.companyID);
    await assertMayEdit(kind, shipment, actor);
    await assertSupplierInvoice(actor.companyID, parts.columns.supplierInvoiceId);
    const status = (parts.status ?? "open") as AnyClaimStatus;
    // A new cargo claim is looked after by whoever raised it, unless somebody is named. When who
    // raised it can't be read it is nobody's: an owner can be named afterwards.
    const owner =
      kind !== "cargo"
        ? {}
        : parts.ownerUserId !== undefined
          ? await ownerOf(parts.ownerUserId)
          : { ownerUserId: actor.userID, ownerName: await userEmailOf(actor.userID).catch(() => "") };
    const values = { shipmentId, kind, ...parts.text, ...parts.columns, ...owner, ...(parts.status !== undefined ? { status } : {}) };
    if (kind === "cargo") {
      checkCargoState({ status, noticeDate: values.noticeDate ?? null, insurerNotifiedOn: values.insurerNotifiedOn ?? null, settledAmount: values.settledAmount ?? null, settledCurrency: values.settledCurrency ?? "" }, claimCarrierOf(shipment));
    }
    // A new claim starts open; one created closed is stamped as closed now.
    const stamps = await stampsFor(parts.status as AnyClaimStatus | undefined, "open", actor.userID);
    const limits = await limitsForAnswer(actor.companyID);
    const row = await shipmentClaimRepository.inTransaction(async (tx) => {
      const created = await shipmentClaimRepository.insertClaim(actor.companyID, { ...values, ...stamps }, tx);
      await recordAndSync(tx, actor, shipmentId, [{ field: CLAIM_HISTORY.created, oldValue: null, newValue: claimSummary(created, claimCarrierOf(shipment)) }]);
      return created;
    });
    return claimView(row, this.deadlines(shipment, limits));
  }

  async update(actor: Actor, shipmentId: string, id: string, input: ClaimChangeInput, expectedUpdatedAt?: string): Promise<ShipmentClaimView> {
    const parts = checked(input);
    // A deleted shipment's claims are not shown, so they are not changed either (nor its Claim field).
    const shipment = await liveShipment(shipmentId, actor.companyID);
    const existing = isUuid(id) ? await shipmentClaimRepository.findClaim(id, shipmentId, actor.companyID) : null;
    if (!existing) throw APIError.notFound("Claim not found");
    // The stored claim's kind decides the door - and its owner as stored: whoever is named it now may change it.
    await assertMayEdit(existing.kind, shipment, actor, existing);
    checkKind(existing.kind, parts);
    checkNoticeDays(existing.kind, { ...parts.text, ...parts.columns }, existing);
    await assertSupplierInvoice(actor.companyID, parts.columns.supplierInvoiceId, existing.supplierInvoiceId);
    const owner = existing.kind === "cargo" && parts.ownerUserId !== undefined ? await ownerOf(parts.ownerUserId) : {};
    const status = parts.status as AnyClaimStatus | undefined;
    const data: ClaimFields = { ...parts.text, ...parts.columns, ...owner, ...(status !== undefined ? { status } : {}) };
    // A manager confirmed that the insurer, told on that day, knew of that notice; with either day changed or taken back they have not.
    const moved = (day: "noticeDate" | "insurerNotifiedOn") => data[day] !== undefined && data[day] !== existing[day];
    if (moved("noticeDate") || moved("insurerNotifiedOn")) Object.assign(data, { lateNoticeConfirmedAt: null, lateNoticeConfirmedBy: "" });
    // Test Council S7-02: a claim raised in Trucking holds the haulier's invoice, and closed or lowered here the full
    // price is paid - a manager decided it, and only a manager gives it up. Its reason and notes stay everybody's.
    if (existing.truckingExceptionId && !isDetailsManager(actor.role) && changesClaimDecision(existing, data)) {
      throw APIError.permissionDenied(TRUCKING_CLAIM_REFUSAL);
    }
    // Who changed it is kept: Trucking refuses that manager the approval of the haulier's full payment.
    if (existing.truckingExceptionId && changesClaimDecision(existing, data)) data.decisionByUserId = actor.userID || null;
    const after = { ...existing, ...data } as ShipmentClaimRecord;
    if (existing.kind === "cargo") checkCargoState(after, claimCarrierOf(shipment));
    // The status decides whether the stamps move.
    Object.assign(data, await stampsFor(status, existing.status, actor.userID));
    const limits = await limitsForAnswer(actor.companyID);
    const row = await shipmentClaimRepository.inTransaction(async (tx) => {
      // What the history says it was is what it was: a change saved meanwhile is not written over unseen.
      const locked = await shipmentClaimRepository.findClaim(existing.id, shipmentId, actor.companyID, tx, true);
      if (!locked) throw APIError.notFound("Claim not found");
      if (locked.status !== existing.status || locked.ownerUserId !== existing.ownerUserId) throw APIError.aborted(CLAIM_CHANGED_MEANWHILE);
      // A window opened before a colleague's save sends what it saw: its save is refused, not written over theirs (SHP-1141).
      if (expectedUpdatedAt && iso(locked.updatedAt) !== expectedUpdatedAt) throw APIError.aborted(CLAIM_CHANGED_MEANWHILE);
      // S7-02 judged again on the row as it is under the lock (Review 3): an amount a manager changed in the same
      // moment is not written over by a user's save that sent the old amount "as it is".
      if (locked.truckingExceptionId && !isDetailsManager(actor.role) && changesClaimDecision(locked, data)) throw APIError.permissionDenied(TRUCKING_CLAIM_REFUSAL);
      const saved = await shipmentClaimRepository.updateClaim(existing.id, shipmentId, actor.companyID, data, tx);
      if (!saved) throw APIError.notFound("Claim not found");
      const lines: Line[] = [];
      if (saved.status !== existing.status) lines.push(statusLine(saved, existing.status, saved.status, claimCarrierOf(shipment)));
      if (saved.ownerUserId !== existing.ownerUserId) {
        lines.push({ field: CLAIM_HISTORY.owner, oldValue: `${claimWords(saved)}: ${existing.ownerName || "nobody"}`, newValue: `${claimWords(saved)}: ${saved.ownerName || "nobody"}` });
      }
      const changed = claimChangeWords(locked, saved, claimCarrierOf(shipment));
      if (changed) lines.push({ field: CLAIM_HISTORY.changed, ...changed });
      await recordAndSync(tx, actor, shipmentId, lines);
      return saved;
    });
    return claimView(row, this.deadlines(shipment, limits));
  }

  /**
   * A manager confirms that the insurer knows the carrier was notified after the deadline (Owl Council 4, K26): the claim
   * leaves the managers' pages. The day the insurer was told must be on the claim, and the notice late by the job's own
   * deadline - or, on a road job, possibly by Trucking's only. `expectedUpdatedAt`: the claim as shown.
   */
  async confirmLateNotice(actor: Actor, shipmentId: string, id: string, expectedUpdatedAt: string): Promise<ShipmentClaimView> {
    if (!isDetailsManager(actor.role)) throw APIError.permissionDenied("Only a manager confirms that the insurer knows of a late notice");
    const shipment = await liveShipment(shipmentId, actor.companyID);
    const limits = await claimTimeLimitsService.of(actor.companyID);
    const deadlines = this.deadlines(shipment, limits);
    const by = await userEmailOf(actor.userID);
    const row = await shipmentClaimRepository.inTransaction(async (tx) => {
      const claim = isUuid(id) ? await shipmentClaimRepository.findClaim(id, shipmentId, actor.companyID, tx, true) : null;
      if (!claim || claim.kind !== "cargo") throw APIError.notFound("Claim not found");
      if (iso(claim.updatedAt) !== expectedUpdatedAt) throw APIError.aborted(CLAIM_CHANGED_MEANWHILE);
      if (!isOpenClaim(claim.kind, claim.status) || !claim.noticeDate || claim.lateNoticeConfirmedAt) throw APIError.failedPrecondition("This claim has no late notice to confirm");
      // Late by the job's own deadline - or, in time by it, late only by Trucking's: Trucking → Managers counts the notice
      // deadline from each consignment's own delivery, which the job does not know. That is a road job's, with the time
      // limits on (as the Claim tab offers it). A claim in time anywhere else was never late (review of system-29).
      const lateHere = lateNoticeOpen(claim, deadlines.noticeBy);
      if (!lateHere && !(limits.enabled && claimCarrierOf(shipment) === "haulier")) throw APIError.failedPrecondition("This claim was notified in time: there is no late notice to confirm");
      if (!claim.insurerNotifiedOn) throw APIError.failedPrecondition("Fill in the day the insurer was notified on the claim first");
      // A day to come stored before it was refused: the insurer does not know yet.
      if (claim.insurerNotifiedOn > businessDay(new Date())) throw APIError.failedPrecondition(INSURER_DAY_IN_FUTURE);
      const saved = await shipmentClaimRepository.updateClaim(id, shipmentId, actor.companyID, { lateNoticeConfirmedAt: new Date(), lateNoticeConfirmedBy: by }, tx);
      if (!saved) throw APIError.notFound("Claim not found");
      await recordAndSync(tx, actor, shipmentId, [{ field: CLAIM_HISTORY.lateNotice, oldValue: null, newValue: lateNoticeConfirmedWords(claimWords(saved), saved, deadlines.noticeBy, lateHere) }]);
      return saved;
    });
    return claimView(row, deadlines);
  }

  /** A manager only; what was deleted is kept in the job's history. */
  async delete(actor: Actor, shipmentId: string, id: string): Promise<void> {
    if (!isDetailsManager(actor.role)) throw APIError.permissionDenied(CLAIM_DELETE_REFUSAL);
    const shipment = await liveShipment(shipmentId, actor.companyID);
    if (!isUuid(id)) throw APIError.notFound("Claim not found");
    await shipmentClaimRepository.inTransaction(async (tx) => {
      const deleted = await shipmentClaimRepository.deleteClaim(id, shipmentId, actor.companyID, tx, actor.userID || undefined);
      if (!deleted) throw APIError.notFound("Claim not found");
      await recordAndSync(tx, actor, shipmentId, [{ field: CLAIM_HISTORY.deleted, oldValue: claimSummary(deleted, claimCarrierOf(shipment)), newValue: null }]);
    });
  }

  /**
   * A claim against a haulier decided in Trucking (Owl Council 3, D15), filed on its job as a claim on costs,
   * open, by the user who decided it: in the job's history and its Claim field as any claim. Once per
   * exception - a send repeated finds the one filed, even one a manager deleted since (it stays deleted).
   */
  async fileTruckingClaim(actor: Actor, input: TruckingClaimInput): Promise<{ claimId: string; filed: boolean }> {
    const values = truckingClaimValues(input);
    const shipmentId = input.shipmentId.toLowerCase();
    await liveShipment(shipmentId, actor.companyID);
    const [known] = await shipmentClaimRepository.byTruckingExceptions(actor.companyID, [values.truckingExceptionId]);
    if (known) return { claimId: known.id, filed: false };
    try {
      return await shipmentClaimRepository.inTransaction(async (tx) => {
        const created = await shipmentClaimRepository.insertClaim(actor.companyID, { shipmentId, ...values }, tx);
        await recordAndSync(tx, actor, shipmentId, [{ field: CLAIM_HISTORY.created, oldValue: null, newValue: claimSummary(created) }]);
        return { claimId: created.id, filed: true };
      });
    } catch (err) {
      // Filed by a send at the same moment: that one stands.
      if (!isUniqueViolation(err)) throw err;
      const [same] = await shipmentClaimRepository.byTruckingExceptions(actor.companyID, [values.truckingExceptionId]);
      if (!same) throw err;
      return { claimId: same.id, filed: false };
    }
  }

  /**
   * A damage or shortage recorded in Trucking (Owl Council 3, S5) on its job's claims file: the cargo claim it
   * opened before (a send repeated, even one a manager deleted since: it stays deleted); else the job's open
   * cargo claim, which it is added to (addToOpenClaim; the oldest, when there are several); else a new cargo claim,
   * open, Damaged or Incomplete, looked after by the job's Person in Charge (nobody's when that is no user), in the
   * job's history as any claim. `told`: the job was told of this exception before - nothing new is opened
   * then and nothing added (the claim it opened or joined is only found). Null when there is none to give;
   * `claimId` null when the claim it was added to is open no more.
   */
  async truckingCargoClaim(actor: Actor, input: TruckingCargoClaimInput, told: boolean): Promise<{ claimId: string | null; opened: boolean } | null> {
    if (!isUuid(input.truckingExceptionId)) throw APIError.invalidArgument("The exception must be given by its id");
    if (!TRUCKING_CARGO_STATES.includes(input.cargoState)) throw APIError.invalidArgument(`The cargo state must be one of: ${TRUCKING_CARGO_STATES.join(", ")}`);
    const exceptionId = input.truckingExceptionId.toLowerCase();
    const shipment = await liveShipment(input.shipmentId.toLowerCase(), actor.companyID);
    const known = await shipmentClaimRepository.byTruckingCargoException(actor.companyID, exceptionId);
    if (known) return { claimId: known.id, opened: true };
    const [open] = await shipmentClaimRepository.openCargoClaimsByShipmentIds(actor.companyID, [shipment.id]);
    if (await shipmentAuditRepository.hasValue(actor.companyID, shipment.id, CLAIM_HISTORY.fromTrucking, exceptionId)) return { claimId: open?.id ?? null, opened: false };
    if (told) return null;
    const further = { ...input, truckingExceptionId: exceptionId };
    if (open && (await this.addToOpenClaim(actor, shipment.id, open.id, further))) return { claimId: open.id, opened: false };
    // The Person in Charge by its user id, else by its e-mail (an old value may carry a name after it). Read before
    // anything is written: a claim opened while the users could not be read would stay nobody's for good, as a
    // send repeated finds it opened and changes nothing - so nothing is opened, and Trucking sends it again.
    let users: Awaited<ReturnType<typeof companyUsers>>;
    try {
      users = await companyUsers();
    } catch (err) {
      log.warn(err, "Trucking cargo claim: the company's users could not be read for its owner; nothing was opened", { shipmentId: shipment.id, exceptionId });
      throw APIError.unavailable("The company's users could not be read to give the cargo claim its owner: nothing was opened. Trucking sends the exception again.");
    }
    const picId = (shipment.personInChargeUserId ?? "").toLowerCase();
    const picEmail = shipment.personInCharge.split(" — ")[0]!.trim().toLowerCase();
    const owner = (picId && users.find((u) => u.id.toLowerCase() === picId)) || (picEmail ? users.find((u) => u.email.toLowerCase() === picEmail) : undefined);
    try {
      const done = await shipmentClaimRepository.inTransaction(async (tx) => {
        // Looked for once more with the job locked (Test Council S12-14): another damage of the same job recorded
        // at the same moment may have opened the job's cargo claim since the read above - this one joins it.
        const meanwhile = await shipmentClaimRepository.openCargoClaimUnderJobLock(actor.companyID, shipment.id, tx);
        // The one opened meanwhile may be this exception's own - the same delivery sent twice at once: it opened it,
        // and the answer says so whichever delivery comes second.
        const mine = meanwhile ? await shipmentClaimRepository.byTruckingCargoException(actor.companyID, exceptionId, tx) : null;
        if (mine) return { claimId: mine.id, opened: true };
        // Added in a turn of its own: a save of a claim locks the claim first and the job after it, so must this.
        if (meanwhile) return { claimId: meanwhile.id, opened: false };
        const created = await shipmentClaimRepository.insertClaim(
          actor.companyID,
          {
            shipmentId: shipment.id,
            kind: "cargo",
            cargoState: input.cargoState,
            note: input.note.trim().slice(0, MAX_CLAIM_TEXT),
            status: "open",
            ownerUserId: owner?.id ?? null,
            ownerName: owner?.email ?? "",
            truckingCargoExceptionId: exceptionId,
          },
          tx,
        );
        await recordAndSync(tx, actor, shipment.id, [{ field: CLAIM_HISTORY.created, oldValue: null, newValue: claimSummary(created) }]);
        return { claimId: created.id, opened: true };
      });
      // Closed again between the two turns: Trucking sends the exception again.
      if (!done.opened && !(await this.addToOpenClaim(actor, shipment.id, done.claimId, further))) throw APIError.aborted(CLAIM_CHANGED_MEANWHILE);
      return done;
    } catch (err) {
      // Opened by a send at the same moment: that one stands.
      if (!isUniqueViolation(err)) throw err;
      const same = await shipmentClaimRepository.byTruckingCargoException(actor.companyID, exceptionId);
      if (!same) throw err;
      return { claimId: same.id, opened: true };
    }
  }

  /**
   * Adds a further damage or shortage from Trucking to the open cargo claim: its sentence on a new line under the note,
   * whatever is written there, with a line in the job's history that carries the exception's id - written in the same
   * turn, so the exception sent again adds nothing more. The cargo state is filled in when empty; one that is chosen
   * stays. The claim's updatedAt moves, so a window opened before cannot write its old note over this. Whether the
   * claim has it now: false when it is open no more.
   */
  private async addToOpenClaim(actor: Actor, shipmentId: string, claimId: string, input: TruckingCargoClaimInput): Promise<boolean> {
    return shipmentClaimRepository.inTransaction(async (tx) => {
      const claim = await shipmentClaimRepository.findClaim(claimId, shipmentId, actor.companyID, tx, true);
      if (!claim || !isOpenClaim(claim.kind, claim.status)) return false;
      // Asked with the claim locked: the same delivery sent twice at once is added once.
      if (await shipmentAuditRepository.hasValue(actor.companyID, shipmentId, CLAIM_HISTORY.fromTrucking, input.truckingExceptionId, tx)) return true;
      const added = input.note.trim().slice(0, MAX_CLAIM_TEXT);
      const fillsState = !claim.cargoState.trim();
      const note = claim.note.trim() ? `${claim.note.trimEnd()}\n${added}` : added;
      const saved = await shipmentClaimRepository.updateClaim(claimId, shipmentId, actor.companyID, { note, ...(fillsState ? { cargoState: input.cargoState } : {}) }, tx);
      if (!saved) return false;
      const said = `${claimWords(claim)}: ${fillsState ? `cargo state set to ${input.cargoState} · ` : ""}${added}`;
      await recordAndSync(tx, actor, shipmentId, [{ field: CLAIM_HISTORY.fromTrucking, oldValue: input.truckingExceptionId, newValue: said }]);
      return true;
    });
  }

  /**
   * Of these shipments, those with a claim still open, of either kind (Warehouse's retention, Review 5 M3: a
   * driver's evidence is erased for every shipment not returned here). Ids that are no ids are left out. `closedSince`: one closed since then counts too.
   */
  async shipmentsWithOpenClaims(companyId: string, shipmentIds: readonly string[], closedSince?: Date): Promise<string[]> {
    const ids = [...new Set(shipmentIds.filter(isUuid))];
    return ids.length ? shipmentClaimRepository.shipmentIdsWithOpenClaims(companyId, ids, closedSince) : [];
  }

  /** Where the claims Trucking filed from these exceptions stand (a deleted one says so); one not filed (yet) is left out. */
  async truckingClaimStates(companyId: string, exceptionIds: string[]): Promise<TruckingClaimState[]> {
    const ids = [...new Set(exceptionIds.filter(isUuid).map((v) => v.toLowerCase()))];
    if (ids.length > TRUCKING_CLAIMS_MAX_IDS) throw APIError.invalidArgument(`At most ${TRUCKING_CLAIMS_MAX_IDS} exceptions at once`);
    if (!ids.length) return [];
    return (await shipmentClaimRepository.byTruckingExceptions(companyId, ids)).map(truckingState);
  }

  /**
   * The company's live claims on costs on any of the shipments or against any of the supplier
   * invoices (for Accounts Payable: an open one holds the invoice's payment). Ids that are no ids
   * match nothing; with none of either, nothing is read.
   */
  async costClaims(companyId: string, shipmentIds: string[] = [], supplierInvoiceIds: string[] = []): Promise<CostClaimFact[]> {
    const ids = (list: string[]) => [...new Set(list.filter(isUuid).map((v) => v.toLowerCase()))];
    const shipments = ids(shipmentIds);
    const invoices = ids(supplierInvoiceIds);
    if (shipments.length > COST_CLAIMS_MAX_IDS || invoices.length > COST_CLAIMS_MAX_IDS) {
      throw APIError.invalidArgument(`At most ${COST_CLAIMS_MAX_IDS} shipments and ${COST_CLAIMS_MAX_IDS} supplier invoices at once`);
    }
    if (!shipments.length && !invoices.length) return [];
    return (await shipmentClaimRepository.listCostClaims(companyId, shipments, invoices)).map(fact);
  }
}

export const claimService = new ClaimService();
