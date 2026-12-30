import { APIError, ErrCode } from "encore.dev/api";
import log from "encore.dev/log";
import { customers, quotes, shipments } from "~encore/clients";
import { iso } from "../../../lib/db/serialize";
import { assertShipmentExists } from "../../../lib/shipmentRefs";
import {
  BILLED,
  BILLED_LATE_DECIDED,
  BILLED_REAL_COST_CHANGED,
  assertNotBilled,
  billedBuyingProblem,
  billedRefusesOutright,
  billedLateRealCosts,
  changesVendorOnly,
  isBilled,
  keepsItsInvoice,
  lateRealCost,
  leavesBuyingCostAlone,
  leavesItsInvoice,
  touchesRealCost,
} from "../lib/billedLock";
import { toChargeCode } from "../../../lib/chargeCodes";
import { buyingLineText } from "../lib/costHistory";
import { tellCostHistory } from "./costHistory.service";
import { statusesFollow } from "./sellingStatusFollow";
import { canDecideQuoteInquiry, quoteCostCopyRefusal } from "../../../lib/salesPolicy";
import { isSalesReference } from "../../../lib/salesReference";
import { isUuid } from "../../../lib/uuid";
import { businessDay, isRealYmd } from "../../../lib/businessDate";
import { userEmailOf } from "../../../lib/companyUsers";
import { constraintOf } from "../../../lib/db/errors";
import { definedOnly, toDecimal } from "../lib/amounts";
import { BILLING_CURRENCIES } from "../lib/billingCurrencies";
import { assertMaxChars } from "../../../lib/textLength";
import { movedOn } from "../lib/lineWas";
import { splitAmount } from "../lib/costSplit";
import { invoiceLineProblem, invoiceNumberKey, invoiceRows, invoiceRowsProblem, isSameDocument, onMasterJob, ontoEstimates } from "../lib/invoiceLines";
import { bookedWhere, lineAmount, onOtherInvoice, sameInvoiceLines } from "../lib/supplierInvoices";
import { qtyOrOne } from "../lib/invoiceCalc";
import { supplierInvoiceRepository, type NumberedLine } from "../repositories/supplierInvoice.repository";
import { supplierInvoiceService } from "./supplierInvoice.service";
import { invoiceElsewhere, namesItsInvoice } from "./invoiceAlsoOn";
import { invoiceCostRepository, type BeforeLineWrite, type RealCostAsRead } from "../repositories/invoiceCost.repository";
import { additionalChargeRepository } from "../repositories/additionalCharge.repository";
import { billingSettingsRepository } from "../repositories/billingSettings.repository";
import { billingOverrideRepository } from "../repositories/billingOverride.repository";
import { generatedInvoiceRepository } from "../repositories/generatedInvoice.repository";
import { sellingCostRepository } from "../repositories/sellingCost.repository";
import { customsInvoiceLineRepository, customsInvoiceRepository } from "../repositories/customsInvoice.repository";
import { quoteCostImportRepository } from "../repositories/quoteCostImport.repository";
import { startBilling, startingBillingCurrency, startOrFollowBilling } from "./billingStart.service";
import { quoteFixedChanged } from "../utils/quoteCostImport.utils";
import { truckingLinesRepository } from "../repositories/truckingLines.repository";
import { isQuoteAnchor, sameCostCodes } from "../utils/truckingLines.utils";
import { quoteLinesToCostRows } from "../utils/quoteCostImport.utils";
import type { InvoiceCostRecord, NewInvoiceCostRecord } from "../schemas/invoiceCost.schema";
import type { InvoiceSellingCostRecord, NewInvoiceSellingCostRecord } from "../schemas/invoiceSellingCost.schema";
import type {
  InvoiceAdditionalChargeRecord,
  NewInvoiceAdditionalChargeRecord,
} from "../schemas/invoiceAdditionalCharge.schema";
import type { BillingSettingsRecord } from "../schemas/billingSettings.schema";
import type { BillingOverrideRecord } from "../schemas/billingOverride.schema";
import type { GeneratedInvoiceRecord } from "../schemas/generatedInvoice.schema";
import type {
  AdditionalChargeInput,
  AdditionalChargeItem,
  BillingOverrideItem,
  BillingSettingsInput,
  BillingSettingsItem,
  BuyingCostInput,
  BuyingWas,
  CategoryCostInput,
  CostSplitInput,
  InvoiceLinesInput,
  InvoiceLinesRow,
  CostSplitResultLine,
  CostsQuoteItem,
  GeneratedInvoiceItem,
  InvoiceCostItem,
  InvoicingData,
  SellingCostInput,
  SellingCostItem,
  ShareMasterJob,
  QuoteImportResult,
  QuoteImportTarget,
  RealCostWas,
  SellingWas,
} from "../interfaces/interfaces";

// ── Rows → API items ──

const toCostItem = (r: InvoiceCostRecord): InvoiceCostItem => ({
  id: r.id,
  shipmentId: r.shipmentId,
  category: r.category,
  description: r.description,
  estQty: r.estQty,
  estAmount: r.estAmount,
  estCurrency: r.estCurrency,
  realQty: r.realQty,
  realAmount: r.realAmount,
  realCurrency: r.realCurrency,
  unit: r.unit,
  invoiceNumber: r.invoiceNumber,
  received: r.received,
  receivedAt: r.receivedAt ? r.receivedAt.toISOString() : null,
  paidOn: r.paidOn ?? "",
  paidBy: r.paidOn ? (r.paidBy ?? "") : "",
  paidAt: r.paidOn && r.paidAt ? r.paidAt.toISOString() : null,
  vendor: r.vendor,
  haulierId: r.haulierId,
  supplierCustomerId: r.supplierCustomerId,
  supplierInvoiceId: r.supplierInvoiceId ?? null,
  sortOrder: r.sortOrder,
  sourceTruckingRef: r.sourceTruckingRef,
  sourceMasterJobRef: r.sourceMasterJobRef,
  sourceQuoteNumber: r.sourceQuoteNumber,
});

/** A line's real cost as the page sent it was ("" for none), as stored: undefined for a part not sent. */
const realCostWasOf = (was: RealCostWas): RealCostAsRead =>
  definedOnly({
    realQty: toDecimal(was.realQtyWas, "realQtyWas"),
    realAmount: toDecimal(was.realAmountWas, "realAmountWas"),
    // A line always has a currency: none sent is no part of it.
    realCurrency: was.realCurrencyWas || undefined,
  });

/** The other parts of a buying line as the page showed them, as stored. */
const buyingWasOf = (was: BuyingWas = {}): RealCostAsRead =>
  definedOnly({
    category: chargeCodeOf(was.category),
    description: was.description,
    vendor: was.vendor,
    invoiceNumber: was.invoiceNumber,
    estQty: toDecimal(was.estQty, "was.estQty"),
    estAmount: toDecimal(was.estAmount, "was.estAmount"),
    estCurrency: was.estCurrency || undefined,
  });

/** A selling line's parts as the page showed them, as stored. */
const sellingWasOf = (was: SellingWas = {}): Partial<Pick<InvoiceSellingCostRecord, "category" | "description" | "qty" | "amount" | "currency" | "vatCode">> =>
  definedOnly({
    category: chargeCodeOf(was.category),
    description: was.description,
    qty: toDecimal(was.qty, "was.qty"),
    amount: toDecimal(was.amount, "was.amount"),
    currency: was.currency || undefined,
    vatCode: was.vatCode === undefined ? undefined : ((was.vatCode || null) as InvoiceSellingCostRecord["vatCode"]),
  });

/** Whether the line's real cost is no longer what the page sent it was: amounts compared as numbers (mock test run F1). */
const realCostMovedOn = (current: InvoiceCostRecord, was: RealCostAsRead): boolean => {
  const differs = (now: string | null, then: string | null | undefined) =>
    then !== undefined && (now === null || then === null ? now !== then : Number(now) !== Number(then));
  return (
    differs(current.realQty, was.realQty) ||
    differs(current.realAmount, was.realAmount) ||
    (was.realCurrency !== undefined && current.realCurrency !== was.realCurrency)
  );
};

/**
 * The real cost a billed line's write is made on, as read (mock council S1-06): all three parts - quantity, amount and
 * currency - as the page sent them where it did (mock test run F1), else as read here. Read here alone, two people who
 * both loaded the line before either saved both pass, and the later save silently wins; on the changed part alone, a
 * currency picked over someone else's newer amount goes in beside it (mock test run F1, M1).
 */
const realCostAsRead = (current: InvoiceCostRecord, was: RealCostAsRead = {}): RealCostAsRead => ({
  realQty: current.realQty,
  realAmount: current.realAmount,
  realCurrency: current.realCurrency,
  ...was,
});

const toSellingItem = (r: InvoiceSellingCostRecord): SellingCostItem => ({
  id: r.id,
  shipmentId: r.shipmentId,
  category: r.category,
  description: r.description,
  customer: r.customer,
  qty: r.qty,
  amount: r.amount,
  currency: r.currency,
  invoice: r.invoice,
  sourceBuyId: r.sourceBuyId,
  sourceQuoteNumber: r.sourceQuoteNumber,
  vatCode: r.vatCode,
  sortOrder: r.sortOrder,
  sourceTruckingRef: r.sourceTruckingRef,
  sourceMasterJobRef: r.sourceMasterJobRef,
  sourceCreditNoteId: r.sourceCreditNoteId,
  sourceWarehouseRef: r.sourceWarehouseRef,
  createdAt: r.createdAt.toISOString(),
});

const toChargeItem = (r: InvoiceAdditionalChargeRecord): AdditionalChargeItem => ({
  id: r.id,
  shipmentId: r.shipmentId,
  invoiceNumber: r.invoiceNumber,
  vendor: r.vendor,
  description: r.description,
  estAmount: r.estAmount,
  estCurrency: r.estCurrency,
  realAmount: r.realAmount,
  realCurrency: r.realCurrency,
  sortOrder: r.sortOrder,
});

const toBillingSettingsItem = (r: BillingSettingsRecord): BillingSettingsItem => ({
  id: r.id,
  shipmentId: r.shipmentId,
  billingCurrency: r.billingCurrency,
  roe: r.roe,
  quoteRef: r.quoteRef,
});

const toOverrideItem = (r: BillingOverrideRecord): BillingOverrideItem => ({
  id: r.id,
  shipmentId: r.shipmentId,
  rowKey: r.rowKey,
  billingAmount: r.billingAmount,
});

const toInvoiceItem = (r: GeneratedInvoiceRecord): GeneratedInvoiceItem => ({
  id: r.id,
  shipmentId: r.shipmentId,
  invoiceNumber: r.invoiceNumber,
  invoiceType: r.invoiceType,
  billingCurrency: r.billingCurrency,
  totalAmount: r.totalAmount,
  createdAt: iso(r.createdAt),
});

// ── Inputs → column values (amounts checked, undefined fields left out) ──

// A category is stored as its charge code, however the caller wrote it ("Road freight").
function chargeCodeOf(category: string | undefined) {
  return category === undefined ? undefined : toChargeCode(category);
}

// "" clears the company; anything else must be a company id.
function companyIdOf(value: string | undefined, field: string): string | null | undefined {
  if (value === undefined) return undefined;
  const id = value.trim();
  if (id === "") return null;
  if (!isUuid(id)) throw APIError.invalidArgument(`${field} must be a company id`);
  return id;
}

// "" takes the payment back; anything else must be a real date.
function paidOnOf(value: string | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  const day = value.trim();
  if (day === "") return null;
  if (!isRealYmd(day)) throw APIError.invalidArgument("paidOn must be a date (yyyy-mm-dd)");
  return day;
}

/**
 * When the vendor's invoice came and when it was paid (Council Outlay 7, step 6b): ticking Received stamps
 * the moment (its due day is that plus the supplier's payment days), unticking it clears both, and a cost
 * is paid only once its invoice was received, on a day neither after today nor before the (Prague) day it was
 * received - not checked for a line received before that day was kept - and only with its real cost in: with no
 * amount there is nothing to pay, as a supplier invoice with none is not paid (User Council A1). `current` is the
 * stored line (null for a new one).
 */
export function receiptChanges(
  current: { received: boolean; receivedAt: Date | null; paidOn: string | null; realAmount: string | null } | null,
  changes: Partial<NewInvoiceCostRecord>,
  now: Date,
  today: string,
  by: { userId: string; email: string } | null = null,
): Partial<NewInvoiceCostRecord> {
  const out: Partial<NewInvoiceCostRecord> = {};
  const unpaid = { paidOn: null, paidAt: null, paidByUserId: null, paidBy: null };
  if (changes.received === true && !current?.received) out.receivedAt = now;
  if (changes.received === false) Object.assign(out, { receivedAt: null }, unpaid);
  const received = changes.received ?? current?.received ?? false;
  if (changes.paidOn) {
    if (!received) throw APIError.invalidArgument("Tick Received first: a cost is paid once its invoice came");
    const realAmount = changes.realAmount !== undefined ? changes.realAmount : (current?.realAmount ?? null);
    if (realAmount === null) throw APIError.invalidArgument("Fill in the real cost first: a cost is paid once its amount is in");
    if (changes.paidOn > today) throw APIError.invalidArgument("The day it was paid cannot be after today");
    const receivedAt = out.receivedAt ?? current?.receivedAt ?? null;
    const receivedOn = receivedAt ? businessDay(receivedAt) : "";
    if (changes.paidOn < receivedOn) throw APIError.invalidArgument(`The day it was paid cannot be before its invoice was received (${receivedOn})`);
    // Who noted it and when (K6): Paid is what takes a cost off the supplier's What we owe.
    Object.assign(out, { paidAt: now, paidByUserId: by?.userId || null, paidBy: by?.email || null });
  } else if (changes.paidOn === null) {
    Object.assign(out, unpaid);
  }
  return out;
}

/** What was read of the document as a whole, checked: a day that is no date, or an amount that is no number, is left out. */
function readDetails(input: InvoiceLinesInput) {
  const day = (v: string | undefined) => (v && isRealYmd(v.trim()) ? v.trim() : null);
  const money = (v: string | undefined) => {
    try {
      return v?.trim() ? (toDecimal(v.trim(), "amount") ?? null) : null;
    } catch {
      return null;
    }
  };
  const currency = input.currency?.trim().toUpperCase() ?? "";
  return {
    issueDate: day(input.issueDate),
    dueDate: day(input.dueDate),
    totalNet: money(input.totalNet),
    vatAmount: money(input.vatAmount),
    totalGross: money(input.totalGross),
    currency: /^[A-Z]{3}$/.test(currency) ? currency : null,
  };
}

/** A cost posted by its charge code, planned (planCost): the line it goes onto, or the new one it makes. */
interface CostPlan {
  shipmentId: string;
  existingId: string | null;
  /** The line as it is, and what is written, as Accounts Payable is asked about them */
  line: Parameters<typeof supplierInvoiceService.beforeLineChange>[1];
  write: Partial<NewInvoiceCostRecord>;
  create?: Parameters<typeof invoiceCostRepository.createForCompany>[1];
}
/** The line a planned cost goes onto, as the shipment's History reads it; "" for a new one. */
const planBefore = (plan: CostPlan): string => (plan.existingId ? buyingLineText(plan.line as unknown as InvoiceCostRecord) : "");
type CostWriter = Parameters<typeof invoiceCostRepository.createForCompany>[2];

const bookedAlready = (what: "Invoice" | "Credit note", invoiceNumber: string, where: string) =>
  APIError.failedPrecondition(`${what} ${invoiceNumber} of this supplier is booked already on ${where}: see it on Finance → Accounts Payable`);

/** Who sets a paid day, looked up only when one is set. */
async function payer(changes: Partial<NewInvoiceCostRecord>, actorUserId: string) {
  return changes.paidOn ? { userId: actorUserId, email: await userEmailOf(actorUserId) } : null;
}

/**
 * A line links only a live company of the Customer Database with a supplier role (m8): read as the user, so
 * one they cannot open is refused too. Only a link that changes is checked.
 */
export async function assertSupplierCompany(id: string | null | undefined, current: string | null): Promise<void> {
  if (!id || id === current) return;
  let roles: string[];
  try {
    roles = (await customers.customerGet({ id })).customer.roles;
  } catch (err) {
    if (err instanceof APIError && err.code === ErrCode.NotFound) throw APIError.invalidArgument("The supplier is not a company of the Customer Database");
    throw err;
  }
  if (!roles.some((r) => r !== "customer")) throw APIError.invalidArgument("The company picked is no supplier: give it a supplier role in the Customer Database first");
}

/**
 * A vendor written without a link names no company any more: the line's link goes with the old text (C-7), as
 * typing over a picked name unlinks it in Costs Breakdown. The same text sent again keeps it.
 */
function unlinkOnVendorChange(current: { vendor: string } | null, changes: Partial<NewInvoiceCostRecord>): Partial<NewInvoiceCostRecord> {
  if (changes.vendor === undefined || changes.supplierCustomerId !== undefined || changes.vendor === current?.vendor) return {};
  return { supplierCustomerId: null };
}

// The supplier roles of the Customer Database: every role but customer.
type CompanyRole = Parameters<typeof customers._internalCompaniesWithRole>[0]["role"];
const SUPPLIER_ROLES: readonly CompanyRole[] = ["haulier", "rail_operator", "first_last_mile_haulier", "shipping_line", "co_loader", "agent", "handling_agent"];

/**
 * Buying rows with only the links that name a live supplier of the Customer Database (C-7): a quote's document
 * comes from browsers, and a supplier linked on another shipment may have been deleted or lost its supplier role
 * since, so an id that is no supplier of this company is dropped and the name stays, typed.
 */
export async function withLiveSuppliers<T extends { supplierCustomerId: string | null }>(rows: T[]): Promise<T[]> {
  const ids = [...new Set(rows.flatMap((r) => (r.supplierCustomerId ? [r.supplierCustomerId.toLowerCase()] : [])))];
  if (!ids.length) return rows;
  const found = await Promise.all(SUPPLIER_ROLES.map((role) => customers._internalCompaniesWithRole({ role, ids })));
  const live = new Set(found.flatMap((f) => f.companies.map((c) => c.id.toLowerCase())));
  return rows.map((r) => {
    const id = r.supplierCustomerId?.toLowerCase() ?? null;
    return { ...r, supplierCustomerId: id && live.has(id) ? id : null };
  });
}

// What a line's texts may be at most: far above anything typed or copied from a quote (fault 305).
const LINE_TEXT_LIMITS: [field: string, max: number, label: string][] = [
  ["category", 200, "Category"],
  ["description", 1000, "Description"],
  ["customer", 1000, "Invoice text"],
  ["vendor", 300, "Vendor"],
  ["invoiceNumber", 100, "Invoice number"],
  ["unit", 50, "Unit"],
  ["currency", 10, "Currency"],
  ["estCurrency", 10, "Currency"],
  ["realCurrency", 10, "Currency"],
];
function assertLineTexts(input: object): void {
  for (const [field, max, label] of LINE_TEXT_LIMITS) {
    const value = (input as Record<string, unknown>)[field];
    if (typeof value === "string") assertMaxChars(value, max, label);
  }
}

/** The id a page gives a line it adds, so that sending it again after a lost answer adds no second one (fault 293). */
function newLineId(lineId: string | undefined): { id?: string } {
  if (!lineId) return {};
  if (!isUuid(lineId)) throw APIError.invalidArgument("lineId must be a UUID");
  return { id: lineId.toLowerCase() };
}

export function buyingChanges(input: BuyingCostInput): Partial<NewInvoiceCostRecord> {
  assertLineTexts(input);
  return definedOnly({
    ...input,
    paidOn: paidOnOf(input.paidOn),
    category: chargeCodeOf(input.category),
    haulierId: companyIdOf(input.haulierId, "haulierId"),
    supplierCustomerId: companyIdOf(input.supplierCustomerId, "supplierCustomerId"),
    estQty: toDecimal(input.estQty, "estQty"),
    estAmount: toDecimal(input.estAmount, "estAmount"),
    realQty: toDecimal(input.realQty, "realQty"),
    realAmount: toDecimal(input.realAmount, "realAmount"),
  });
}

/** Whether a buying write gives the line an estimated quantity or amount. */
export function setsEstimate(changes: Partial<NewInvoiceCostRecord>): boolean {
  return (changes.estQty ?? null) !== null || (changes.estAmount ?? null) !== null;
}

const quoteEstimateOnly = () =>
  APIError.failedPrecondition("this shipment's estimated buying costs come from its quote: a line added here gets a real cost only");

export function sellingChanges(input: SellingCostInput): Partial<NewInvoiceSellingCostRecord> {
  assertLineTexts(input);
  return definedOnly({
    ...input,
    category: chargeCodeOf(input.category),
    qty: toDecimal(input.qty, "qty"),
    amount: toDecimal(input.amount, "amount"),
    // "" goes back to the default by the customer's country and the trade direction
    vatCode: input.vatCode === undefined ? undefined : input.vatCode || null,
  });
}

export function chargeChanges(input: AdditionalChargeInput): Partial<NewInvoiceAdditionalChargeRecord> {
  assertLineTexts(input);
  return definedOnly({
    ...input,
    estAmount: toDecimal(input.estAmount, "estAmount"),
    realAmount: toDecimal(input.realAmount, "realAmount"),
  });
}

/**
 * Refuses a buying cost posted by charge code (document reading, a master job's split) onto a job
 * whose cost of that code Trucking keeps: the haulier's cost is already there from the trip and
 * would be counted twice.
 */
export async function assertNotKeptByTrucking(companyId: string, shipmentIds: string[], code: string): Promise<void> {
  // The road codes count as one cost: a hand-posted "pickup" on a job Trucking prices as
  // "road_freight" is the same haulier cost twice.
  const codes = sameCostCodes(code);
  for (const id of shipmentIds) {
    if (await truckingLinesRepository.hasBuyingOfCategories(companyId, id, codes)) {
      const job = await assertShipmentExists(id);
      throw APIError.failedPrecondition(
        `Job ${job.jobNumber} has its ${code.replace(/_/g, " ")} cost from Trucking: enter the haulier's invoice in Trucking (Haulier invoices), not here, or it is counted twice`,
      );
    }
  }
}

// The sales quote the costs were copied from, read from the quotes service. A reference that
// names no sales quote, or one that cannot be read, gives null: the costs load all the same.
async function costsQuoteOf(quoteRef: string | undefined): Promise<CostsQuoteItem | null> {
  const quoteNumber = (quoteRef ?? "").trim();
  if (!isSalesReference(quoteNumber)) return null;
  try {
    const { quote } = await quotes.salesQuoteGet({ quoteNumber });
    return { quoteNumber: quote.quoteNumber, validUntil: quote.validUntil, ownerName: quote.ownerName };
  } catch (err) {
    if (!(err instanceof APIError && err.code === ErrCode.NotFound)) log.warn(err, "the quote of a shipment's costs was not read", { quoteNumber });
    return null;
  }
}

/** A billing currency picked on the job: one of those the app invoices in, not whatever was sent (fault 43); the one it has already stays. */
function billingCurrencyOf(value: string | undefined, current: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const code = value.trim().toUpperCase();
  if (!BILLING_CURRENCIES.has(code) && code !== current) throw APIError.invalidArgument(`${code || "Nothing"} is not a currency the app invoices in`);
  return code;
}

const INVOICED_ROW = "This selling row is on an issued invoice — credit the invoice to change it";
/** A billed line's number changed by someone else meanwhile (it is on another supplier invoice now): the later save is refused. */
const LINE_CHANGED = "This line was changed meanwhile by someone else: reload the job to see it, then type yours again if it is still needed";

const LINE_GONE = "This line was added before and is deleted now: reload the job";

/** Whether a supplier invoice still waits for approval: booked and unpaid. */
const isOpenInvoice = (h: { status: string; paidOn: string | null } | null) => !!h && h.status === "booked" && !h.paidOn;

/** A change of the row's place in the list only: it prints nothing different on an invoice. */
const onlyReorders = (input: SellingCostInput) =>
  Object.entries(input).every(([key, value]) => key === "sortOrder" || value === undefined);

/**
 * The master jobs these rows are shares of, by number ("" = deleted): a billed shipment that left one keeps its share,
 * which is told by the master job it came from. Undefined when they can't be read: the costs load all the same.
 */
async function shareMasterJobsOf(rows: readonly { sourceMasterJobRef: string | null }[]): Promise<ShareMasterJob[] | undefined> {
  const ids = [...new Set(rows.flatMap((r) => r.sourceMasterJobRef?.split(":")[1] ?? []))];
  if (!ids.length) return [];
  try {
    const { masterJobs } = await shipments._internalMasterJobBasics({ ids });
    return ids.map((id) => ({ id, mczNumber: masterJobs.find((m) => m.id === id)?.mczNumber ?? "" }));
  } catch (err) {
    log.warn(err, "the master jobs of a shipment's shares could not be read");
    return undefined;
  }
}

class InvoicingService {
  async getInvoicingData(shipmentId: string, companyId: string): Promise<InvoicingData> {
    const [costs, sellingCosts, additionalCharges, billingSettings, billingOverrides, generatedInvoices] = await Promise.all([
      invoiceCostRepository.listByShipmentId(shipmentId, companyId),
      sellingCostRepository.listByShipmentId(shipmentId, companyId),
      additionalChargeRepository.listByShipmentId(shipmentId, companyId),
      billingSettingsRepository.getByShipmentId(shipmentId, companyId),
      billingOverrideRepository.listByShipmentId(shipmentId, companyId),
      generatedInvoiceRepository.listByShipmentId(shipmentId, companyId),
    ]);
    // A billed line's late real cost not yet approved stays open on the job (mock council M1).
    const lateOpen = await billedLateRealCosts(shipmentId, companyId, costs);
    return {
      costs: costs.map((r) => (lateOpen.has(r.id) ? { ...toCostItem(r), lateRealCostOpen: true } : toCostItem(r))),
      // A consignment's quote-anchor marker (n8, B1) bills nothing and is no line of Costs Breakdown.
      sellingCosts: sellingCosts.filter((r) => !isQuoteAnchor(r.sourceTruckingRef)).map(toSellingItem),
      additionalCharges: additionalCharges.map(toChargeItem),
      billingSettings: billingSettings ? toBillingSettingsItem(billingSettings) : null,
      billingOverrides: billingOverrides.map(toOverrideItem),
      generatedInvoices: generatedInvoices.map(toInvoiceItem),
      costsQuote: await costsQuoteOf(billingSettings?.quoteRef),
      shareMasterJobs: await shareMasterJobsOf([...costs, ...sellingCosts]),
    };
  }

  // ── Buying costs: free lines of the Costs Breakdown ──
  // Once a shipment holds buying lines copied from a quote, the estimate is the quote's alone: a
  // line added by hand carries a real cost only (setsEstimate / quoteEstimateOnly).
  async addBuyingCost(shipmentId: string, companyId: string, input: BuyingCostInput, actorUserId = "", lineId?: string): Promise<InvoiceCostItem> {
    await assertNotBilled(shipmentId, companyId);
    const changes = buyingChanges(input);
    const values = { ...newLineId(lineId), shipmentId, category: "", ...changes, ...receiptChanges(null, changes, new Date(), businessDay(new Date()), await payer(changes, actorUserId)) };
    await assertShipmentExists(shipmentId);
    await assertSupplierCompany(changes.supplierCustomerId, null);
    if (setsEstimate(values) && (await invoiceCostRepository.hasQuoteRows(companyId, shipmentId))) throw quoteEstimateOnly();
    // A line with a number joins its supplier invoice: not a paid one, and an approved one is approved again - in the
    // line's own write, so a line not added (sent again for a line deleted since) keeps the approval.
    const created = await invoiceCostRepository.addLine(companyId, values, (tx) =>
      supplierInvoiceService.beforeLineChange({ companyID: companyId, userID: actorUserId }, { supplierInvoiceId: null, shipmentId }, values, undefined, tx),
    );
    if (!created) throw APIError.alreadyExists(LINE_GONE);
    // Under the line's own id: added again after a lost answer, it is told once.
    await tellCostHistory(companyId, shipmentId, [{ id: created.id, what: "buying", before: "", after: buyingLineText(created) }]);
    return this.matched(created, companyId, actorUserId, "typed");
  }

  /** After a write of a job's line: it is matched to its supplier invoice (Accounts Payable), and answered as it is then. */
  private async matched(row: InvoiceCostRecord, companyId: string, actorUserId: string, source: "typed" | "reading"): Promise<InvoiceCostItem> {
    const touched = await supplierInvoiceService.afterLineWrite({ companyID: companyId, userID: actorUserId }, { shipmentIds: [row.shipmentId] }, source);
    const now = touched.length ? await invoiceCostRepository.findLine(row.id, companyId, row.shipmentId) : null;
    return toCostItem(now ?? row);
  }

  // A row copied from a quote keeps the quote's charge, words and estimate (QUOTE_FIXED_FIELDS):
  // a change to them is refused, the same value sent back with the rest of the row is not one.
  // Which quote a row came from is set when it is copied and never changes afterwards.
  async updateBuyingCost(id: string, companyId: string, shipmentId: string, request: BuyingCostInput & RealCostWas & { was?: BuyingWas }, actorUserId = ""): Promise<InvoiceCostItem> {
    // The real cost the page last loaded is no change of the line: kept apart from what is written (mock test run F1).
    const { realQtyWas, realAmountWas, realCurrencyWas, was: lineWas, ...input } = request;
    // Billed: what leaves the cost alone goes on, and so does a late supplier invoice's real cost typed with
    // its number on a line that has no real cost yet (User Council Q1); whether the line has them is read with it.
    const billed = !leavesBuyingCostAlone(input) && (await isBilled(shipmentId, companyId));
    const refusedOutright = billed && billedRefusesOutright(input);
    if (refusedOutright && !changesVendorOnly(input)) throw APIError.failedPrecondition(BILLED);
    const changes = buyingChanges(input);
    const current = await invoiceCostRepository.findLine(id, companyId, shipmentId);
    if (!current) throw APIError.notFound("Buying cost not found");
    // A new vendor on a billed line: refused, with the reason a line on an approved or paid supplier invoice stays there (S22-056).
    if (refusedOutright) {
      const onDecided = !!current.supplierInvoiceId && keepsItsInvoice(await supplierInvoiceRepository.byId(companyId, current.supplierInvoiceId));
      throw APIError.failedPrecondition(onDecided ? BILLED_LATE_DECIDED : BILLED);
    }
    // A billed line's real cost typed by someone who loaded it before another's save of it: refused at once, not
    // written over theirs (mock test run F1). The write below is made on it too, for a save landing in between.
    const was = touchesRealCost(input) ? realCostWasOf({ realQtyWas, realAmountWas, realCurrencyWas }) : {};
    // On a job not billed too (fault 292), where the same value saved twice (a lost answer sent again) is no conflict.
    if (billed ? realCostMovedOn(current, was) : movedOn(current, was, changes).length > 0) throw APIError.aborted(BILLED_REAL_COST_CHANGED);
    // So is any other part of the line the page says what it showed of.
    const lineAsRead = buyingWasOf(lineWas);
    if (movedOn(current, lineAsRead, changes).length) throw APIError.aborted(LINE_CHANGED);
    // A late real cost stays open until its supplier invoice is approved or paid (mock council M1).
    const billedProblem = billed ? billedBuyingProblem(input, current, await lateRealCost(shipmentId, companyId, current)) : null;
    if (billedProblem) throw APIError.failedPrecondition(billedProblem);
    // Past the rule with a real cost on the line already: a late one put right while its invoice waits for approval.
    // An approval landing meanwhile keeps it as approved - it is not sent back to be approved by this change - and the
    // write below goes through only while the invoice is still booked and unpaid (system-21 mock council review).
    const lateFix = billed && current.realAmount != null && touchesRealCost(input) && !!current.supplierInvoiceId;
    // Billed: a new number or supplier takes the line off its supplier invoice - refused while that is approved or paid,
    // or the approval would be taken back from the job page and the late real cost open again (system-21 review). Off
    // one still waiting for approval it goes, and an approval landing meanwhile is kept, as for a late fix.
    const leaving =
      !!current.supplierInvoiceId && leavesItsInvoice(changes, current) && (billed || (leavesBuyingCostAlone(input) && (await isBilled(shipmentId, companyId))));
    const leftInvoice = leaving ? await supplierInvoiceRepository.byId(companyId, current.supplierInvoiceId as string) : null;
    if (keepsItsInvoice(leftInvoice)) throw APIError.failedPrecondition(BILLED_LATE_DECIDED);
    const keepDecided = lateFix || leftInvoice?.status === "booked";
    // A number or supplier typed anew may put the line on a supplier invoice other jobs are on too: said once saved.
    // Reading a document asks before (postInvoiceLines); a typed one goes on, as one invoice for several jobs is common.
    const namesInvoice = namesItsInvoice(changes, current);
    await assertSupplierCompany(changes.supplierCustomerId, current.supplierCustomerId);
    if (current.sourceQuoteNumber && quoteFixedChanged(current, changes).length) {
      throw APIError.failedPrecondition(`this cost was copied from ${current.sourceQuoteNumber}: its category, description and estimate stay as the quote has them`);
    }
    if (!current.sourceQuoteNumber && setsEstimate(changes) && (await invoiceCostRepository.hasQuoteRows(companyId, shipmentId))) throw quoteEstimateOnly();
    // A line of a supplier invoice (Accounts Payable): paid for the whole invoice there, kept as paid once it is. What it
    // refuses is refused here, first; an approval it takes back is taken back in the write's own transaction below, so a
    // write refused as changed meanwhile keeps it, and one that goes through never leaves the invoice approved unseen.
    const asked = [
      { companyID: companyId, userID: actorUserId },
      current as unknown as Parameters<typeof supplierInvoiceService.beforeLineChange>[1],
      { ...changes, ...unlinkOnVendorChange(current, changes) },
    ] as const;
    await supplierInvoiceService.beforeLineChange(...asked, { ...(keepDecided ? { keepDecided: true } : {}), checkOnly: true });
    const now = new Date();
    const receipt = receiptChanges(current, changes, now, businessDay(now), await payer(changes, actorUserId));
    // Ticking Received is stamped by the database, from the row as it is when written: the line read above may
    // have been unticked meanwhile (C-5).
    const stamp = changes.received === true ? now : undefined;
    if (stamp) delete receipt.receivedAt;
    // A billed line's real cost is written only onto the real cost as it was read above: two people typing a late
    // real cost on one line at once both read it, and the later save is refused instead of silently winning (mock
    // council S1-06). All three parts of it, whichever is changed, as the page sent them (mock test run F1, M1). A late
    // fix, and a line leaving its invoice, only while that invoice is still on the line, booked and unpaid.
    // Not billed: the parts the page told, as they are now.
    const readNow = <K extends keyof RealCostAsRead & keyof InvoiceCostRecord>(parts: Partial<Record<K, unknown>>) =>
      Object.fromEntries((Object.keys(parts) as K[]).map((k) => [k, current[k]])) as RealCostAsRead;
    const asRead = !touchesRealCost(input) ? undefined : billed ? realCostAsRead(current, was) : Object.keys(was).length ? readNow(was) : undefined;
    const openInvoiceId = keepDecided ? (current.supplierInvoiceId as string) : undefined;
    const lineCondition = Object.keys(lineAsRead).length ? readNow(lineAsRead) : undefined;
    const condition = asRead || lineCondition || openInvoiceId ? { ...asRead, ...lineCondition, ...(openInvoiceId ? { openInvoiceId } : {}) } : undefined;
    let row: InvoiceCostRecord | null;
    try {
      row = await invoiceCostRepository.updateLineAfter(id, companyId, shipmentId, { ...changes, ...unlinkOnVendorChange(current, changes), ...receipt }, stamp, condition, (tx) =>
        supplierInvoiceService.beforeLineChange(...asked, keepDecided ? { keepDecided: true } : undefined, tx),
      );
    } catch (err) {
      // The database refused a paid day on a line someone unticked Received on meanwhile.
      if (constraintOf(err) === "invoice_cost_paid_check") throw APIError.failedPrecondition("Its invoice is no longer ticked Received: reload, then mark it paid again");
      throw err;
    }
    if (!row && condition) {
      // Its supplier invoice was approved or paid meanwhile: the late real cost, and the line on it, stay as they are now.
      if (openInvoiceId && !isOpenInvoice(await supplierInvoiceRepository.byId(companyId, openInvoiceId))) throw APIError.failedPrecondition(BILLED_LATE_DECIDED);
      throw APIError.aborted(asRead ? BILLED_REAL_COST_CHANGED : LINE_CHANGED);
    }
    if (!row) throw APIError.notFound("Buying cost not found");
    await tellCostHistory(companyId, shipmentId, [{ what: "buying", before: buyingLineText(current), after: buyingLineText(row) }]);
    const cost = await this.matched(row, companyId, actorUserId, "typed");
    return cost.supplierInvoiceId && namesInvoice ? { ...cost, ...(await invoiceElsewhere(companyId, cost.supplierInvoiceId, { shipmentId })) } : cost;
  }

  // A row copied from a quote is not deleted: the estimate stays the quote's.
  async deleteBuyingCost(id: string, companyId: string, shipmentId: string, actorUserId = ""): Promise<void> {
    await assertNotBilled(shipmentId, companyId);
    const current = await invoiceCostRepository.findLine(id, companyId, shipmentId);
    if (!current) throw APIError.notFound("Buying cost not found");
    if (current.sourceQuoteNumber) {
      throw APIError.failedPrecondition(`this cost was copied from ${current.sourceQuoteNumber}: it stays as the quote has it`);
    }
    await supplierInvoiceService.beforeLineChange({ companyID: companyId, userID: actorUserId }, current as unknown as Parameters<typeof supplierInvoiceService.beforeLineChange>[1], "delete");
    if (!(await invoiceCostRepository.softDeleteLine(id, companyId, shipmentId))) throw APIError.notFound("Buying cost not found");
    await tellCostHistory(companyId, shipmentId, [{ what: "buying", before: buyingLineText(current), after: "" }]);
    await supplierInvoiceService.afterLineWrite({ companyID: companyId, userID: actorUserId }, { shipmentIds: [shipmentId] }, "typed");
  }

  /**
   * Undo of a delete (C-6): the line comes back as it was - when its invoice was received, its payment and who
   * noted it - at `sortOrder` when given, not as a new line. One with an estimate of its own is refused once the
   * shipment's estimate is its quote's.
   */
  async restoreBuyingCost(id: string, companyId: string, shipmentId: string, sortOrder?: number, actorUserId = ""): Promise<InvoiceCostItem> {
    await assertNotBilled(shipmentId, companyId);
    await assertShipmentExists(shipmentId);
    const deleted = await invoiceCostRepository.findDeletedLine(id, companyId, shipmentId);
    if (!deleted) throw APIError.notFound("Deleted buying cost not found");
    if (!deleted.sourceQuoteNumber && setsEstimate(deleted) && (await invoiceCostRepository.hasQuoteRows(companyId, shipmentId))) throw quoteEstimateOnly();
    // Back onto its invoice: not a paid one (it would bill more than was paid), an approved one is approved again - in
    // the line's own write, so a line not brought back (replaced by a later copy, or back already) keeps the approval.
    const row = await invoiceCostRepository.restoreLine(id, companyId, shipmentId, sortOrder, (tx) =>
      supplierInvoiceService.beforeLineChange({ companyID: companyId, userID: actorUserId }, { supplierInvoiceId: null, shipmentId }, { ...deleted, supplierInvoiceId: null }, undefined, tx),
    );
    if (row === "replaced") throw APIError.failedPrecondition("This line was replaced by another copy of a quote: bringing it back would count its cost twice");
    if (!row) throw APIError.notFound("Deleted buying cost not found");
    await tellCostHistory(companyId, shipmentId, [{ what: "buying", before: "", after: buyingLineText(row) }]);
    return this.matched(row, companyId, actorUserId, "typed");
  }

  /**
   * A buying cost posted by its charge code (master jobs, document reading). It goes onto the
   * shipment's first line of that code - so a real cost lands on the estimate it belongs to
   * instead of a second line - and a line is created when the shipment has none. On a billed
   * shipment (lib/billedLock) an estimate is not changed, and a real cost never replaces one the
   * line has already: the supplier's invoice comes as a new line. A line holding another invoice's number keeps
   * it: the second invoice for the charge comes as a new line, never over the first (Accounts Payable D19) - unless
   * the user asked to replace it (`replace`: a split's Replace), when its invoice is matched again.
   */
  async upsertCost(
    shipmentId: string,
    companyId: string,
    category: string,
    input: CategoryCostInput,
    actorUserId = "",
    opts: { replace?: boolean; supplierCustomerId?: string | null; received?: boolean } = {},
  ): Promise<InvoiceCostItem> {
    const code = toChargeCode(category);
    await assertNotKeptByTrucking(companyId, [shipmentId], code);
    const changes = buyingChanges(input);
    // A supplier's invoice posted from a read document: linked to its supplier and booked Received (Accounts Payable D6, D13).
    if (opts.supplierCustomerId) changes.supplierCustomerId = opts.supplierCustomerId;
    if (opts.received) changes.received = true;
    const billed = await isBilled(shipmentId, companyId);
    if (billed && (changes.estAmount !== undefined || changes.estCurrency !== undefined)) throw APIError.failedPrecondition(BILLED);
    // Checked again under the shipment's trucking-lines lock, so a Trucking push running at the
    // same moment can't slip its line in between the check and this write.
    return truckingLinesRepository.withShipmentLock(companyId, shipmentId, async (tx) => {
      await assertNotKeptByTrucking(companyId, [shipmentId], code);
      const plan = await this.planCost(shipmentId, companyId, code, changes, billed, opts.replace === true);
      // An approval is taken back in the lock's transaction, after its locks: a write that then fails keeps it.
      await supplierInvoiceService.beforeLineChange({ companyID: companyId, userID: actorUserId }, plan.line, plan.write, undefined, tx);
      // withShipmentLock holds the billing-currency lock already: a plain write in its transaction, which asks for none of its own.
      return { row: await this.writeCost(companyId, plan, tx), before: planBefore(plan) };
    }).then(async ({ row, before }) => {
      await tellCostHistory(companyId, shipmentId, [{ what: "buying", before, after: buyingLineText(row) }]);
      return this.matched(row, companyId, actorUserId, "reading");
    });
  }

  /** The line a cost of the code goes onto: the one its invoice is on already (posted again, D19), else the charge's first line. */
  private async lineOfCode(shipmentId: string, companyId: string, code: string, invoiceNumber: string | undefined, supplierCustomerId: string | null | undefined): Promise<InvoiceCostRecord | null> {
    const sameInvoice = invoiceNumber && invoiceNumberKey(invoiceNumber) ? await invoiceCostRepository.findByCategory(shipmentId, companyId, code, { number: invoiceNumber, supplierCustomerId }) : null;
    return sameInvoice ?? invoiceCostRepository.findByCategory(shipmentId, companyId, code);
  }

  /** Where a cost posted by its charge code goes (upsertCost) and what is written, read under the shipment's lock. */
  private async planCost(shipmentId: string, companyId: string, code: string, changes: Partial<NewInvoiceCostRecord>, billed: boolean, replace: boolean): Promise<CostPlan> {
    const existing = await this.lineOfCode(shipmentId, companyId, code, changes.invoiceNumber, changes.supplierCustomerId);
    // On a shipment priced from a quote the real cost lands and the estimate stays the quote's.
    const quoted = existing?.sourceQuoteNumber || (await invoiceCostRepository.hasQuoteRows(companyId, shipmentId));
    const kept = quoted ? definedOnly({ ...changes, estAmount: undefined, estCurrency: undefined }) : changes;
    const posted = !!existing && (existing.realAmount !== null || !!existing.invoiceNumber.trim());
    const newNumber = kept.invoiceNumber !== undefined ? invoiceNumberKey(kept.invoiceNumber) : "";
    const otherInvoice = !replace && !!existing && onOtherInvoice(existing, { invoiceNumber: kept.invoiceNumber ?? "", supplierCustomerId: kept.supplierCustomerId });
    if (existing && !(billed && posted) && !otherInvoice) {
      const renumbered = !!newNumber && invoiceNumberKey(existing.invoiceNumber) !== newNumber;
      return {
        shipmentId,
        existingId: existing.id,
        line: existing as unknown as CostPlan["line"],
        write: {
          ...kept,
          ...unlinkOnVendorChange(existing, kept),
          // The amount posted is the whole amount: never times the quantity the line was priced by (none counts as 1).
          ...(kept.realAmount !== undefined && qtyOrOne(existing.realQty) !== 1 ? { realQty: null } : {}),
          ...(kept.received && (!existing.received || renumbered) ? { receivedAt: new Date() } : {}),
        },
      };
    }
    await assertShipmentExists(shipmentId);
    const fresh = otherInvoice ? definedOnly({ ...kept, estAmount: undefined, estQty: undefined, estCurrency: undefined }) : kept;
    return {
      shipmentId,
      existingId: null,
      line: { supplierInvoiceId: null, shipmentId },
      write: fresh,
      create: { shipmentId, category: code, ...fresh, ...(fresh.received ? { receivedAt: new Date() } : {}) },
    };
  }

  /** Writes a planned cost; `writer`: the transaction it is written in, with the others of its split. */
  private async writeCost(companyId: string, plan: CostPlan, writer?: CostWriter): Promise<InvoiceCostRecord> {
    if (plan.create) return invoiceCostRepository.createForCompany(companyId, plan.create, writer);
    const row = await invoiceCostRepository.updateLine(plan.existingId!, companyId, plan.shipmentId, plan.write, undefined, undefined, writer);
    if (!row) throw APIError.notFound("Buying cost not found");
    return row;
  }

  /**
   * The Accounts Payable record a split invoice was booked on, with what was read of the document kept on it;
   * null when none (no part was written).
   */
  async bookedSplit(companyId: string, input: CostSplitInput): Promise<string | null> {
    const supplierCustomerId = companyIdOf(input.supplierCustomerId, "supplierCustomerId") ?? null;
    const supplier = { supplierCustomerId, haulierId: null, vendor: input.vendor ?? "" };
    const id = await supplierInvoiceRepository.idOf(companyId, supplier, invoiceNumberKey(input.invoiceNumber));
    if (id) {
      const read = readDetails({ ...input, lines: [] } as unknown as InvoiceLinesInput);
      try {
        await supplierInvoiceRepository.fillFromReading(companyId, id, read);
      } catch (err) {
        log.warn(err, "the read invoice's details could not be kept on its record");
      }
    }
    return id;
  }

  /**
   * One vendor invoice split over shipments by weight (a master job's invoice by freight tons):
   * the parts add up to the total to the cent and are posted as the real cost of each
   * shipment's line of the code. A shipment of weight 0 gets nothing. A shipment that already
   * has a real cost of the code keeps it unless it is in `overwriteShipmentIds` - a billed one
   * keeps it whatever is asked (lib/billedLock), and says so. Another invoice's cost gets the part
   * as a new line beside it (Accounts Payable D19); one of this invoice or of no number may be the
   * same cost, so the part is left out and not handed to the others. `dryRun` only answers the split and what each shipment has. The parts are written in one
   * transaction under all the shipments' locks: all of them, or none when one is refused or fails, so a
   * second try never counts a part twice. An invoice booked already elsewhere is said, and refused unless allowed.
   */
  async splitCost(companyId: string, input: CostSplitInput, actorUserId = ""): Promise<CostSplitResultLine[]> {
    const code = toChargeCode(input.category);
    const total = toDecimal(input.total, "total");
    if (!total || Number(total) <= 0) throw APIError.invalidArgument("total must be above 0");
    const supplierCustomerId = companyIdOf(input.supplierCustomerId, "supplierCustomerId") ?? null;
    if (input.requireSupplier && !input.dryRun && !supplierCustomerId) {
      throw APIError.invalidArgument("Pick the supplier from the Customer Database: an invoice is booked for a supplier");
    }
    await assertSupplierCompany(supplierCustomerId, null);
    const ids = input.lines.map((l) => l.shipmentId);
    if (!ids.every(isUuid)) throw APIError.invalidArgument("shipmentId must be a shipment id");
    if (new Set(ids).size !== ids.length) throw APIError.invalidArgument("a shipment is listed twice");
    const weights = input.lines.map((l) => l.weight);
    if (weights.some((w) => !Number.isFinite(w) || w < 0)) throw APIError.invalidArgument("a weight must be a number of at least 0");
    if (!weights.some((w) => w > 0)) throw APIError.invalidArgument("no shipment has a weight to split by");

    // A job whose cost of the code Trucking keeps would count it twice: refused before anything is written.
    await assertNotKeptByTrucking(companyId, input.lines.filter((l) => l.weight > 0).map((l) => l.shipmentId), code);
    const parts = splitAmount(total, weights);
    const overwrite = new Set(input.overwriteShipmentIds ?? []);
    const vendor = input.vendor?.trim() ?? "";
    const sharing = input.lines.filter((l) => l.weight > 0).map((l) => l.shipmentId);
    const decide = async (): Promise<{ lines: CostSplitResultLine[]; elsewhere: NumberedLine[] }> => {
      // The split's own lines (a part kept, filled or replaced) are no second booking: a part never adds to them.
      const elsewhere = sameInvoiceLines(await supplierInvoiceRepository.linesOfNumber(companyId, input.invoiceNumber), { supplierCustomerId, vendor, creditNote: false }).filter(
        (l) => l.postedFromLines || l.category !== code || !l.shipmentId || !sharing.includes(l.shipmentId),
      );
      const lines: CostSplitResultLine[] = [];
      for (const [i, line] of input.lines.entries()) {
        const row = await this.lineOfCode(line.shipmentId, companyId, code, input.invoiceNumber, supplierCustomerId);
        // What the job bears by the line, not the price of one of its units.
        const cost = (r: InvoiceCostRecord) => ({ realAmount: lineAmount(r.realAmount, r.realQty).toFixed(2), realCurrency: r.realCurrency, invoiceNumber: r.invoiceNumber });
        const existing = row?.realAmount ? cost(row) : null;
        const others = (await invoiceCostRepository.realCostsOfCategory(line.shipmentId, companyId, code)).filter((r) => r.id !== row?.id).map(cost);
        const amount = line.weight > 0 ? parts[i]! : null;
        // A second, different invoice for the charge never stands in for the first (owner's answer 23 Dec).
        const beside = !!existing && !!row && onOtherInvoice(row, { invoiceNumber: input.invoiceNumber, supplierCustomerId });
        // A billed shipment's real cost stays: the part never replaces it.
        const billed = await isBilled(line.shipmentId, companyId);
        const written = !input.dryRun && amount !== null && (!existing || beside || (overwrite.has(line.shipmentId) && !billed));
        lines.push({ shipmentId: line.shipmentId, amount, existing, beside, others, written, billed, bookedElsewhere: elsewhere.length > 0 });
      }
      return { lines, elsewhere };
    };
    if (input.dryRun) return (await decide()).lines;

    const actor = { companyID: companyId, userID: actorUserId };
    const told: { shipmentId: string; before: string; after: string }[] = [];
    const result = await truckingLinesRepository.withShipmentLock(companyId, sharing, async (tx) => {
      // Under the locks: what a Trucking push or another post wrote meanwhile is seen.
      await assertNotKeptByTrucking(companyId, sharing, code);
      const { lines, elsewhere } = await decide();
      const written = lines.filter((l) => l.written);
      if (written.length && elsewhere.length && !input.allowRepeat) throw bookedAlready("Invoice", input.invoiceNumber.trim(), bookedWhere(elsewhere, sharing));
      // One of the invoice's own parts stays while another is added: they would no longer come to the invoice's total.
      const ownStays = lines.some((l) => !l.written && !l.beside && !!l.existing && !!invoiceNumberKey(l.existing.invoiceNumber));
      const added = written.some((l) => !l.existing || l.beside);
      if (ownStays && added && !input.allowRepeat) throw bookedAlready("Invoice", input.invoiceNumber.trim(), "one of these jobs");
      const plans: CostPlan[] = [];
      for (const l of written) {
        const changes = buyingChanges({ realAmount: l.amount!, realCurrency: input.currency, invoiceNumber: input.invoiceNumber.trim(), ...(vendor ? { vendor } : {}) });
        // Linked to its supplier and booked Received (Accounts Payable D6, D13).
        if (supplierCustomerId) Object.assign(changes, { supplierCustomerId, received: true });
        plans.push(await this.planCost(l.shipmentId, companyId, code, changes, l.billed, overwrite.has(l.shipmentId)));
      }
      // What Accounts Payable refuses for one part refuses them all, before any approval is taken back; the approvals
      // are taken back in the parts' transaction, so a part that fails keeps them all.
      for (const p of plans) await supplierInvoiceService.beforeLineChange(actor, p.line, p.write, { checkOnly: true });
      for (const p of plans) await supplierInvoiceService.beforeLineChange(actor, p.line, p.write, undefined, tx);
      for (const p of plans) told.push({ shipmentId: p.shipmentId, before: planBefore(p), after: buyingLineText(await this.writeCost(companyId, p, tx)) });
      return lines;
    }, input.invoiceNumber);
    for (const { shipmentId, before, after } of told) await tellCostHistory(companyId, shipmentId, [{ what: "buying", before, after }]);
    const written = result.filter((l) => l.written).map((l) => l.shipmentId);
    if (written.length) await supplierInvoiceService.afterLineWrite(actor, { shipmentIds: written }, "reading");
    return result;
  }

  /**
   * An invoice read line by line: each line on the shipment its B/L names, any other shared out. Per
   * shipment and charge its real cost goes onto the estimate it belongs to while that has no real cost
   * or invoice yet (a quote's estimate is then not counted beside it), else onto a new buying row, so a
   * second invoice never overwrites the first. A credit note is always a new row with the minus. The
   * same invoice number under the same charge would count twice: said, and refused unless allowed. A
   * master job's invoice only reaches the master job's live shipments (onMasterJob). A dry run makes
   * every check the post makes and writes nothing.
   */
  async postInvoiceLines(companyId: string, input: InvoiceLinesInput, actorUserId = ""): Promise<{ rows: InvoiceLinesRow[]; supplierInvoiceId: string | null }> {
    const invoiceNumber = input.invoiceNumber.trim();
    if (!invoiceNumber) throw APIError.invalidArgument("the invoice number is missing");
    if (!input.lines.length) throw APIError.invalidArgument("the invoice has no lines");
    const creditNote = input.creditNote === true;
    // A new invoice names its supplier from the Customer Database (Accounts Payable D13).
    const supplierCustomerId = companyIdOf(input.supplierCustomerId, "supplierCustomerId") ?? null;
    if (input.requireSupplier && !supplierCustomerId) throw APIError.invalidArgument("Pick the supplier from the Customer Database: an invoice is booked for a supplier");
    await assertSupplierCompany(supplierCustomerId, null);
    const read = readDetails(input);
    let lines = input.lines.map((line) => {
      const label = line.item?.trim() || line.category || "A line";
      const ids = [line.shipmentId, ...(line.split ?? []).map((s) => s.shipmentId)].filter((id): id is string => id !== undefined);
      if (!ids.every(isUuid)) throw APIError.invalidArgument("shipmentId must be a shipment id");
      // "0x1F", "1e3" or a third decimal would be read as some other number than the one meant.
      return { ...line, amount: toDecimal(line.amount, `${label}: the amount`) ?? "" };
    });
    if (input.masterJobId !== undefined) {
      if (!isUuid(input.masterJobId)) throw APIError.invalidArgument("masterJobId must be a master job id");
      // Read as the caller: a master job that is not the company's is refused there.
      const { houses } = await shipments._internalMasterJobInvoiceHouses({ masterJobId: input.masterJobId });
      const placed = onMasterJob(lines, houses, input.splitMethod);
      if ("problem" in placed) throw APIError.invalidArgument(placed.problem);
      lines = placed.lines;
    } else if (lines.some((l) => !l.shipmentId)) {
      // Weights come from the master job's own data, so a line is only shared out over one.
      throw APIError.invalidArgument("A line without a shipment is shared over a master job's shipments: give the master job");
    }
    for (const line of lines) {
      const problem = invoiceLineProblem(line);
      if (problem) throw APIError.invalidArgument(problem);
    }
    const rows = invoiceRows(lines, { creditNote });
    const rowsProblem = invoiceRowsProblem(rows, { creditNote });
    if (rowsProblem) throw APIError.invalidArgument(rowsProblem);
    const shipmentIds = [...new Set(rows.map((r) => r.shipmentId))];
    for (const id of shipmentIds) await assertShipmentExists(id);
    const kept = async () => {
      for (const row of rows) await assertNotKeptByTrucking(companyId, [row.shipmentId], row.category);
    };
    // Checked first so nothing starts (and a dry run says it), and again under the shipments' locks:
    // a Trucking push can't slip in between.
    await kept();
    const key = (r: { shipmentId: string; category: string }) => `${r.shipmentId} ${r.category}`;
    const earlier = new Set((await invoiceCostRepository.ofInvoiceNumber(companyId, shipmentIds, invoiceNumber)).filter((r) => isSameDocument(r, creditNote)).map(key));
    const repeatedRefusal = () => APIError.failedPrecondition(`${creditNote ? "Credit note" : "Invoice"} ${invoiceNumber} is already on one of these shipments under the same charge`);
    // The same supplier's invoice of this number booked already anywhere else - on other jobs, a Master Job or under
    // another charge, read, split or typed: maybe the same invoice twice. Said like a repeat, and refused unless allowed.
    const ownKeys = new Set(rows.map(key));
    const elsewhere = async () =>
      sameInvoiceLines(await supplierInvoiceRepository.linesOfNumber(companyId, invoiceNumber), { supplierCustomerId, vendor: input.vendor ?? "", creditNote }).filter(
        (l) => !l.shipmentId || !ownKeys.has(key({ shipmentId: l.shipmentId, category: l.category })),
      );
    const bookedElsewhere = await elsewhere();
    const elsewhereRefusal = (found: NumberedLine[]) => bookedAlready(creditNote ? "Credit note" : "Invoice", invoiceNumber, bookedWhere(found, shipmentIds));
    const answer = (ontoEstimate: boolean[]): InvoiceLinesRow[] =>
      rows.map((r, i) => ({
        shipmentId: r.shipmentId,
        category: r.category,
        amount: r.amount,
        currency: r.currency,
        repeated: earlier.has(key(r)),
        ontoEstimate: ontoEstimate[i] ?? false,
        bookedElsewhere: bookedElsewhere.length > 0,
      }));
    if (input.dryRun) {
      const open = creditNote ? [] : await invoiceCostRepository.openEstimateRows(companyId, shipmentIds, [...new Set(rows.map((r) => r.category))]);
      return { rows: answer(ontoEstimates(rows, open).map((id) => id !== null)), supplierInvoiceId: null };
    }
    if (earlier.size && rows.some((r) => earlier.has(key(r))) && !input.allowRepeat) throw repeatedRefusal();
    // Refused before Accounts Payable is touched, so a post that writes nothing takes no approval back.
    if (bookedElsewhere.length && !input.allowRepeat) throw elsewhereRefusal(bookedElsewhere);
    // Not onto a paid invoice, whatever is allowed; an approved one is approved again (D8, D11) - in the rows' own
    // transaction once its locks are held, before what is checked again there: a post refused there keeps the approval.
    const before: BeforeLineWrite = (tx) =>
      supplierInvoiceService.beforeLineChange(
        { companyID: companyId, userID: actorUserId },
        { supplierInvoiceId: null, shipmentId: shipmentIds[0] ?? "" },
        { invoiceNumber, vendor: input.vendor ?? "", supplierCustomerId },
        { creditNote },
        tx,
      );
    // Both checked again under the locks: another post of the invoice may have been written meanwhile.
    const check = async () => {
      await kept();
      const found = input.allowRepeat ? [] : await elsewhere();
      if (found.length) throw elsewhereRefusal(found);
    };
    // The repeat is checked again under the locks, where two posts of one invoice wait for each other.
    const written = await invoiceCostRepository.addInvoiceRows(
      companyId,
      invoiceNumber,
      rows.map((r) => ({ shipmentId: r.shipmentId, category: r.category, description: r.description, realAmount: r.amount, realCurrency: r.currency })),
      { vendor: input.vendor?.trim() ?? "", fillEstimates: !creditNote, allowRepeat: input.allowRepeat === true, check, supplierCustomerId, received: true, creditNote, before },
    );
    if (written === "repeated") throw repeatedRefusal();
    // One line per shipment for the whole invoice, naming what it put on it.
    for (const shipmentId of shipmentIds) {
      const posted = rows
        .filter((r) => r.shipmentId === shipmentId)
        .map((r) => buyingLineText({ category: r.category, description: r.description, realAmount: r.amount, realCurrency: r.currency }));
      const after = [`${creditNote ? "Credit note" : "Invoice"} ${invoiceNumber}${input.vendor?.trim() ? ` · ${input.vendor.trim()}` : ""}`, ...posted].join("\n");
      await tellCostHistory(companyId, shipmentId, [{ what: "buying", before: "", after }]);
    }
    // Booked on Accounts Payable (D6): the invoice record takes what was read of the document as a whole.
    await supplierInvoiceService.afterLineWrite({ companyID: companyId, userID: actorUserId }, { shipmentIds }, "reading");
    const supplier = { supplierCustomerId, haulierId: null, vendor: input.vendor ?? "" };
    const supplierInvoiceId = await supplierInvoiceRepository.idOf(companyId, supplier, invoiceNumberKey(invoiceNumber), creditNote ? "credit_note" : "invoice");
    if (supplierInvoiceId) {
      try {
        await supplierInvoiceRepository.fillFromReading(companyId, supplierInvoiceId, read);
      } catch (err) {
        log.warn(err, "the read invoice's details could not be kept on its record");
      }
    }
    return { rows: answer(written.ontoEstimate), supplierInvoiceId };
  }

  // ── Selling costs ──
  // A billed shipment still takes selling rows (a late demurrage, storage): they go on its next
  // invoice. Only a row on an issued invoice is refused a change (lib/billedLock). Such a row
  // leaves the job with a charge not invoiced, so its statuses follow (services/sellingStatusFollow).
  async addSellingCost(shipmentId: string, companyId: string, input: SellingCostInput, lineId?: string): Promise<SellingCostItem> {
    const values = { ...newLineId(lineId), shipmentId, ...sellingChanges(input) };
    await assertShipmentExists(shipmentId);
    const follow = statusesFollow(companyId, shipmentId);
    const row = await sellingCostRepository.createLine(companyId, values, follow.after);
    if (!row) throw APIError.alreadyExists(LINE_GONE);
    await follow.deliver();
    return toSellingItem(row);
  }

  async updateSellingCost(id: string, companyId: string, shipmentId: string, input: SellingCostInput, role?: string, was?: SellingWas): Promise<SellingCostItem> {
    // A master job's demurrage taken off the invoice is sold for nothing: a manager's to do, as its
    // deletion is (asked for, then approved). A call from inside the app (no role) may.
    const mayUntickSplit = role === undefined || canDecideQuoteInquiry(role);
    if (input.invoice === false && !mayUntickSplit && (await sellingCostRepository.isSplitRow(id, companyId, shipmentId))) {
      throw APIError.permissionDenied("Only a manager can take a master job's demurrage off the invoice — ask for the row's deletion instead");
    }
    // A selling row on an issued invoice (not credited) is part of a tax document: it stays as it
    // was invoiced until the invoice is credited. Only its place in the list may move.
    const follow = statusesFollow(companyId, shipmentId);
    const changes = sellingChanges(input);
    // Two people on one line: the later save is refused when the line no longer is what its page showed (fault 292).
    const asShown = sellingWasOf(was);
    const asRead = (now: InvoiceSellingCostRecord) => !movedOn(now, asShown, changes).length;
    const row = onlyReorders(input)
      ? await sellingCostRepository.updateLine(id, companyId, shipmentId, changes, { mayUntickSplit })
      : await sellingCostRepository.writeUnlessInvoiced(id, companyId, shipmentId, { data: changes }, { mayUntickSplit, after: follow.after, ...(Object.keys(asShown).length ? { asRead } : {}) });
    if (row === "invoiced") throw APIError.failedPrecondition(INVOICED_ROW);
    if (row === "changed") throw APIError.aborted(LINE_CHANGED);
    if (!row) throw APIError.notFound("Selling cost not found");
    await follow.deliver();
    return toSellingItem(row);
  }

  async deleteSellingCost(id: string, companyId: string, shipmentId: string): Promise<void> {
    const follow = statusesFollow(companyId, shipmentId);
    const row = await sellingCostRepository.writeUnlessInvoiced(id, companyId, shipmentId, { delete: true }, { after: follow.after });
    if (row === "invoiced") throw APIError.failedPrecondition(INVOICED_ROW);
    if (!row) throw APIError.notFound("Selling cost not found");
    await follow.deliver();
  }

  /**
   * Undo of a delete (faults 96-98): the line comes back as it was - its VAT code, its link to the warehouse charge,
   * when it was added - not as a new one. Its statuses follow as after a line added.
   */
  async restoreSellingCost(id: string, companyId: string, shipmentId: string, sortOrder?: number): Promise<SellingCostItem> {
    await assertShipmentExists(shipmentId);
    const follow = statusesFollow(companyId, shipmentId);
    const row = await sellingCostRepository.restoreLine(id, companyId, shipmentId, sortOrder, follow.after);
    if (row === "replaced") throw APIError.failedPrecondition("This line was replaced meanwhile: bringing it back would charge the customer twice");
    if (!row) throw APIError.notFound("Deleted selling cost not found");
    await follow.deliver();
    return toSellingItem(row);
  }

  // ── Copy from a sales quote ──
  // Copies the cost lines of a sales quote into a shipment's Costs Breakdown, one row per line.
  // The lines are read from the quote as it is stored - under the whole reference, variant
  // suffix included: QCZ...-2 is another quote than QCZ... - and never from what a browser holds.
  // A quote is copied to a side once: a side holding its rows already is left (named in
  // alreadyCopied) while the other is still copied, and with nothing left to copy the copy is
  // refused; `force` copies it again. Lines of an earlier copy on a side that gets new ones make way
  // for them, once the user was told (`replace`): refused before, with what would go in `replaces`.
  // Copied selling rows are new rows,
  // so the invoice guard (rows already on an issued invoice) applies to them as to any other.
  async importQuote(
    shipmentId: string,
    companyId: string,
    quoteNumber: string,
    target: QuoteImportTarget,
    force: boolean,
    replace = force,
  ): Promise<QuoteImportResult> {
    await assertShipmentExists(shipmentId);
    await assertNotBilled(shipmentId, companyId);
    let quote;
    try {
      ({ quote } = await quotes.salesQuoteGet({ quoteNumber }));
    } catch (err) {
      if (err instanceof APIError && err.code === ErrCode.NotFound) throw APIError.notFound(`quote ${quoteNumber} not found`);
      throw err;
    }
    // Only a Won quote's costs. A quote a shipment is created from is Won by now: it is told first.
    const refusal = quoteCostCopyRefusal(quote.effectiveStatus);
    if (refusal) throw APIError.failedPrecondition(`${quote.quoteNumber} - ${refusal}`);
    // The revision of a Won quote stays Won while its prices are changed, so no send gate sees
    // them: costs below its floor are not copied until a manager approved them (Council Outlay 6).
    const wonRevision = typeof quote.data === "object" && quote.data !== null && "wonRevisionOf" in quote.data;
    if (wonRevision && quote.roadMargin?.needsApproval) throw APIError.failedPrecondition(`${quote.quoteNumber} - ${quote.sendBlocked ?? "its margin is below the floor and not approved"}`);
    // A job with a Trucking consignment gets its road freight from Trucking: the quote's trucking lines are left out.
    const skipTrucking = await truckingLinesRepository.hasConsignmentRows(companyId, shipmentId);
    const rows = quoteLinesToCostRows(quote.data, { skipTrucking });
    const buying = target === "sell" ? undefined : await withLiveSuppliers(rows.buying);
    // The copy makes the shipment's billing settings when it has none: billed in its customer's default.
    const billingCurrency = (await billingSettingsRepository.getByShipmentId(shipmentId, companyId))
      ? undefined
      : await startingBillingCurrency(companyId, shipmentId);
    const copied = await quoteCostImportRepository.copy(
      companyId,
      shipmentId,
      quote.quoteNumber,
      { buying, selling: target === "buy" ? undefined : rows.selling },
      force,
      billingCurrency,
      replace || force,
    );
    // The details tell these refusals from the ones above: copying again, or in place of the lines there are, can be asked for.
    if ("refused" in copied) {
      const { replaces } = copied;
      if (copied.refused === "alreadyCopied") {
        throw APIError.failedPrecondition(`costs from ${quote.quoteNumber} were already copied to this shipment`).withDetails({ alreadyCopied: true, replaces });
      }
      throw APIError.failedPrecondition(`Copying ${quote.quoteNumber} replaces the lines copied from ${replaces.quoteNumbers.join(", ")}`).withDetails({ replaces });
    }
    const sides = [copied.buying && `${copied.buying} buying`, copied.selling && `${copied.selling} selling`].filter(Boolean).join(" and ");
    await tellCostHistory(companyId, shipmentId, [{ what: "copied", before: "", after: sides && `${sides} lines from ${quote.quoteNumber}` }]);
    return copied;
  }

  // ── Additional charges ──
  async addAdditionalCharge(shipmentId: string, companyId: string, input: AdditionalChargeInput): Promise<AdditionalChargeItem> {
    await assertNotBilled(shipmentId, companyId);
    const values = { shipmentId, ...chargeChanges(input) };
    await assertShipmentExists(shipmentId);
    return toChargeItem(await additionalChargeRepository.addCharge(companyId, values));
  }

  async updateAdditionalCharge(id: string, companyId: string, shipmentId: string, input: AdditionalChargeInput): Promise<AdditionalChargeItem> {
    await assertNotBilled(shipmentId, companyId);
    const row = await additionalChargeRepository.updateCharge(id, companyId, shipmentId, chargeChanges(input));
    if (!row) throw APIError.notFound("Charge not found");
    return toChargeItem(row);
  }

  async deleteAdditionalCharge(id: string, companyId: string, shipmentId: string): Promise<void> {
    await assertNotBilled(shipmentId, companyId);
    const charge = await additionalChargeRepository.getByIdForCompany(id, companyId);
    if (!charge || charge.shipmentId !== shipmentId) throw APIError.notFound("Charge not found");
    await additionalChargeRepository.softDeleteForCompany(id, companyId);
  }

  // ── Billing ──
  /** Starts a shipment's billing in its customer's default currency (services/billingStart). */
  async startBilling(companyId: string, shipmentId: string): Promise<void> {
    await startBilling(companyId, shipmentId);
  }

  /** A shipment got its customer, or a new one: its billing starts, or follows the new customer's currency while nothing is priced (SHP-0540). */
  async startOrFollowBilling(companyId: string, shipmentId: string, previousCustomerId?: string | null): Promise<void> {
    await startOrFollowBilling(companyId, shipmentId, previousCustomerId);
  }

  async upsertBillingSettings(shipmentId: string, companyId: string, input: BillingSettingsInput): Promise<BillingSettingsItem> {
    const roe = toDecimal(input.roe, "roe", 6);
    if (roe === null) throw APIError.invalidArgument("roe can't be cleared");
    const settings = await billingSettingsRepository.getByShipmentId(shipmentId, companyId);
    const data = definedOnly({ ...input, roe, billingCurrency: billingCurrencyOf(input.billingCurrency, settings?.billingCurrency) });
    if (!settings) {
      await assertShipmentExists(shipmentId);
      // Made now for another field (the ROE): the currency starts as the customer's default too.
      if (data.billingCurrency === undefined) {
        const billingCurrency = await startingBillingCurrency(companyId, shipmentId);
        if (billingCurrency) data.billingCurrency = billingCurrency;
      }
    }
    return toBillingSettingsItem(await billingSettingsRepository.upsert(shipmentId, companyId, data));
  }

  async upsertBillingOverride(shipmentId: string, companyId: string, rowKey: string, billingAmount: string): Promise<BillingOverrideItem> {
    const amount = toDecimal(billingAmount, "billingAmount") ?? null;
    await assertShipmentExists(shipmentId);
    return toOverrideItem(await billingOverrideRepository.upsert(shipmentId, companyId, rowKey, amount));
  }

  /**
   * A deleted shipment's costs, charges, billing and customs lines are retired with it.
   * Generated invoices stay: an issued invoice number is a legal record. Its costs leave the supplier
   * invoices they are on as deleted lines do (an approved one is approved again, one left with no line
   * and never decided goes). Run again on a redelivery, it finds nothing left to do.
   */
  async retireShipment(shipmentId: string, companyId: string): Promise<void> {
    await supplierInvoiceService.beforeShipmentRetired(companyId, shipmentId);
    const [keptOnPaid] = await Promise.all([
      invoiceCostRepository.softDeleteForShipment(shipmentId, companyId),
      sellingCostRepository.softDeleteForShipment(shipmentId, companyId),
      additionalChargeRepository.softDeleteForShipment(shipmentId, companyId),
      billingSettingsRepository.softDeleteForShipment(shipmentId, companyId),
      billingOverrideRepository.softDeleteForShipment(shipmentId, companyId),
      customsInvoiceLineRepository.softDeleteForShipment(shipmentId, companyId),
      customsInvoiceRepository.softDeleteForShipment(shipmentId, companyId),
    ]);
    // A supplier invoice paid before the delete was heard of keeps the deleted job's lines it was paid for.
    if (keptOnPaid) log.warn("a deleted job's lines stay on supplier invoices marked paid", { companyId, shipmentId, lines: keptOnPaid });
    await supplierInvoiceService.afterLineWrite({ companyID: companyId, userID: "" }, { shipmentIds: [shipmentId] }, "typed");
  }
}

export const invoicingService = new InvoicingService();
