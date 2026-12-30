import type { interfaces } from "@/lib/api/client";
import { formatDate } from "@/lib/date";
import { isDeliveryDated } from "@/lib/deliveryDated";
import { documentTypeLabel } from "@/lib/documentTypes";
import { freightKindOf, getTasksForDirection } from "../[jobNumber]/_components/taskDefinitions";
import { needsCustoms, requiredDocumentTypes, type DocumentsJob } from "../_lib/requiredDocuments";

// Setting Shipment Status "Billing" releases the job to Invoicing → To bill (owner's decisions, 2026-10-14 and
// 2026-11-17). The User Council found nothing told operations so, and that the release asked for nothing (O11): the
// owner's answer Q9 (b) is to warn - never to block - with a short list of what the job still lacks, from facts the
// app already has: the Costs tab's lines, the tax date, the customs release, the B/L number of a sea job, the task
// list, the required documents. The grid's status cell and the shipment's page show it in one dialog (BillingReleaseDialog). Pure, so
// it is unit-tested.

/** The hint on the "Billing" option of a Shipment Status list. */
export const BILLING_HINT = "Releases the job to Invoicing → To bill";

/** Is this status "Billing" (stored with its direction, "Billing [EXP]")? */
export const isBillingStatus = (status: string | null | undefined): boolean => /^Billing \[(IMP|EXP|DOM)\]$/.test((status ?? "").trim());

/** The hint on the "Billed" option: the server refuses it by hand on a job without an open invoice (owner's decision of 23 Dec 2026). */
export const BILLED_HINT = "Sets itself once all charges are invoiced; by hand only with an open invoice";

/** The line under a status in its list; "" for one that needs none. */
export const statusHint = (status: string): string => (isBillingStatus(status) ? BILLING_HINT : /^Billed \[/.test(status) ? BILLED_HINT : "");

/** Whether this edit releases a job that was not released: the warning is then shown before anything is saved. */
export function asksBillingRelease(fieldKey: string, value: string, statusBefore: string | null | undefined): boolean {
  return fieldKey === "status" && isBillingStatus(value) && !isBillingStatus(statusBefore);
}

type ReleaseShipment = Pick<
  interfaces.ShipmentItem,
  | "tradeDirection"
  | "department"
  | "freightMode"
  | "actualDeparture"
  | "actualArrival"
  | "actualDeliveryDate"
  | "plannedDeliveryDate"
  | "houseBolNumber"
  | "masterBolNumber"
  | "documentTypes"
  | "customsStatus"
  | "mrn"
  | "customsDeadline"
  | "customsProcedure"
  | "dangerous"
  | "cargoDimensions"
>;
type Value = string | number | null | undefined;
type SellingLine = { qty: Value; amount: Value };
type BuyingLine = { estQty: Value; estAmount: Value; realAmount: Value; invoiceNumber: string | null | undefined; replacedByMasterJob?: boolean };

/** What the warning is worked out from; a part left null could not be read, and nothing is said of it. */
export interface BillingReleaseFacts {
  shipment: ReleaseShipment;
  selling: readonly SellingLine[] | null;
  buying: readonly BuyingLine[] | null;
  /** The keys of the job's ticked tasks. */
  ticked: ReadonlySet<string> | null;
}

const blank = (v: Value): boolean => v === null || v === undefined || String(v).trim() === "";
const num = (v: Value): number => (blank(v) ? 0 : Number(v));
/** A line's value as the server counts it: quantity (blank = 1) times amount (lib/shipmentStatus centsOf). */
const valueOf = (qty: Value, amount: Value): number => (blank(qty) ? 1 : num(qty)) * num(amount);
const lines = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
// The "Billed" tick is the step being taken: it is not missing.
const BILLED_TASKS = new Set(["imp_billed", "exp_billed"]);

/** The tax date the invoice goes by (its DUZP): the delivery of a Domestic or Road Department job, an export's ATD, else the ATA. */
function taxDateGap(s: ReleaseShipment): string | null {
  // An invoice takes the planned delivery while the goods are not delivered yet (fault 308).
  if (isDeliveryDated(s)) {
    if (!blank(s.actualDeliveryDate)) return null;
    return blank(s.plannedDeliveryDate)
      ? "No delivery date (the invoice's tax date): record Delivered on the Tracking tab"
      : `Not delivered yet: the invoice's tax date is the planned delivery, ${formatDate(s.plannedDeliveryDate)}`;
  }
  if ((s.tradeDirection ?? "").trim().toLowerCase() === "export") return blank(s.actualDeparture) ? "No ATD (the invoice's tax date)" : null;
  return blank(s.actualArrival) ? "No ATA (the invoice's tax date)" : null;
}

/**
 * That customs has not released the goods yet. Asked of every job but a Trucking one, which has customs only when it
 * names an MRN or a customs deadline (as the managers' cockpit reads it: goesThroughCustoms), and not of C-Goods:
 * Community goods, which customs does not clear. Said, never held against it.
 */
function customsGap(s: DocumentsJob & { customsStatus?: string | null }): string | null {
  if (!needsCustoms(s)) return null;
  return s.customsStatus === "Customs Cleared/Released" ? null : `Not cleared by customs${s.customsStatus ? `: ${s.customsStatus}` : ""}`;
}

/** What the House BoL's release says of customs that has not released the goods yet, with no MRN if so; null when there is nothing to say. */
export function customsReleaseWarning(s: DocumentsJob & { customsStatus?: string | null }): string | null {
  const gap = customsGap(s);
  return gap && `${gap}${blank(s.mrn) ? ", no MRN" : ""}. You can still release it.`;
}

/** What the job still lacks before billing, in the order a clerk would look; empty when nothing is. */
export function billingGaps({ shipment, selling, buying, ticked }: BillingReleaseFacts): string[] {
  const gaps: string[] = [];
  if (selling && !selling.some((l) => valueOf(l.qty, l.amount) !== 0)) gaps.push("No selling charge with a value on the Costs tab");
  if (buying) {
    // A buying line with neither its real cost nor the supplier's invoice number is still an estimate - not
    // a quote's whose real cost the master job has brought.
    const open = buying.filter((l) => !l.replacedByMasterJob && blank(l.realAmount) && !(l.invoiceNumber ?? "").trim() && valueOf(l.estQty, l.estAmount) !== 0).length;
    if (!buying.length) gaps.push("No buying cost on the Costs tab");
    else if (open) gaps.push(`${lines(open, "buying line", "buying lines")} without a real cost or supplier invoice`);
  }
  const taxDate = taxDateGap(shipment);
  if (taxDate) gaps.push(taxDate);
  const customs = customsGap(shipment);
  if (customs) gaps.push(customs);
  if (freightKindOf(shipment.tradeDirection, shipment.freightMode, shipment.department) === "sea" && blank(shipment.houseBolNumber) && blank(shipment.masterBolNumber)) {
    gaps.push("No B/L number");
  }
  if (ticked) {
    const tasks = getTasksForDirection(shipment.tradeDirection, shipment.freightMode, shipment.department).filter((t) => !BILLED_TASKS.has(t.key));
    const left = tasks.filter((t) => !ticked.has(t.key)).length;
    if (left) gaps.push(`${left} of ${lines(tasks.length, "task", "tasks")} not ticked`);
  }
  const have = new Set(shipment.documentTypes ?? []);
  const missing = requiredDocumentTypes(shipment, have).filter((t) => !have.has(t));
  if (missing.length) gaps.push(`Documents missing: ${missing.map(documentTypeLabel).join(", ")}`);
  return gaps;
}
