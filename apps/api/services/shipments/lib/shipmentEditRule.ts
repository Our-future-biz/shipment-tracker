// Who may change a shipment's details (owner decision, 6 Nov 2026): at user level its Person in
// Charge and its Holiday Cover; a manager, an admin and a superadmin always. A shipment with
// neither named is open to anyone, who can then name one. Customs, the warehouse and invoicing
// work on shipments that aren't theirs, so their own fields stay open to every user. The same list
// is in the web's lib/shipmentEditRule, which makes the screens read-only to match.

import { personEmail } from "../../../lib/cockpitPeopleRules";
import { isCreditApproved } from "./fieldDefaults";
import { dayOf } from "./warehouseFence";

const MANAGER_ROLES = ["superadmin", "admin", "manager"];

/** The fields the other departments keep up, whoever the shipment's people are. */
export const DEPARTMENT_FIELDS: ReadonlySet<string> = new Set([
  // Customs
  "customsStatus",
  "customsPriority",
  "customsDeadline",
  "customsProcedure",
  "customsOffice",
  "mrn",
  "principalParty",
  "principalPartyId",
  "commercialInvoice",
  "commercialInvoices",
  "commercialInvoiceValue",
  "csRecvInvoice",
  "csRecvPacking",
  // Warehouse
  "etaWarehouse",
  "hub",
  "cfs",
  "warehouseReceivedDate",
  "warehouseReleasedDate",
  "warehouseReference",
  "plateNumber",
  // Invoicing
  "invoicingStatus",
]);

/** An invoiced shipment keeps the offer it was invoiced from, until the invoice is credited. */
export const SALES_REFERENCE_INVOICED = "This shipment is invoiced: its Sales Reference can't be changed. Credit the invoice first";

/** Whether this Invoicing Status is Invoiced, however it is written. */
export const isInvoicedStatus = (value: string | null | undefined): boolean => (value ?? "").trim().toLowerCase() === "invoiced";

/** Whether this Shipment Status is Billed (stored with its direction, "Billed [IMP]"). */
export const isBilledStatus = (value: string | null | undefined): boolean => /^billed\b/i.test((value ?? "").trim());

/** Why a person can't set Shipment Status to Billed: the job has no open invoice (owner's decision, 23 Dec 2026). */
export const BILLED_WITHOUT_INVOICE = "This shipment has no open invoice: set Billing instead. It becomes Billed by itself once all its charges are invoiced";

/** Billed was asked for and Invoicing did not answer. */
export const BILLED_UNCHECKED = "Whether the shipment has an open invoice could not be checked, so it was not set to Billed: try again in a moment";

/**
 * Whether a shipment's copies of its parties' names and contacts follow a rename in the Customer
 * Database (owner decision, 17 Nov 2026): not once it is invoiced - a billed shipment keeps the
 * customer, agent and contacts it was billed with. One that is not invoiced follows as before.
 * The renames are bulk writes: partyLinks.repository spells this out in SQL (FOLLOWS_RENAMES).
 */
export const followsPartyRenames = (invoicingStatus: string | null | undefined): boolean => !isInvoicedStatus(invoicingStatus);

/**
 * Why the shipment may not be marked Invoiced, or null when it may (owner decision, 17 Nov 2026):
 * only once all its charges are - every selling line with a value, ticked for Invoice or not, on an
 * issued, not credited invoice. No role is let past it, a manager neither. The count is Invoicing's
 * (_internalChargeCount, by its chargesInvoiced rule in lib/shipmentStatus).
 */
export function invoicedRefusal(charges: { invoiced: number; total: number }): string | null {
  if (charges.total > 0 && charges.invoiced >= charges.total) return null;
  if (charges.total === 0) return "This shipment has no charges to invoice: it can be marked Invoiced once its selling lines are on an invoice";
  return `Not all charges are invoiced: ${charges.invoiced} of ${charges.total} selling lines are on an invoice. Invoice the rest first`;
}

export const DETAILS_REFUSAL = "Only the user in this shipment's Handled By or Holiday Cover, or a manager, can change its details";

/**
 * Whether a department (its name in Settings → Users) is Invoicing's: "Invoicing", "Invoicing CZ",
 * "Invoices". The app has no Invoicing role - Invoicing is open to every role - so a user counts
 * as Invoicing by the department they sit in.
 */
export const isInvoicingDepartment = (name: string | null | undefined): boolean => /^invoic/i.test((name ?? "").trim());

/**
 * Costs Breakdown's "Quantities checked" after an accepted remeasurement (council finding K6): the
 * people of the shipment, a manager, and Invoicing, who bills the quantities.
 */
export const COSTS_CHECK_REFUSAL = "Only the user in Handled By or Holiday Cover, a manager or Invoicing can mark the quantities checked";

/**
 * Why this write may not cancel the job, or null when it may (council finding K22): an invoiced job -
 * its Invoicing Status reads Invoiced, or it has an issued invoice not credited - is cancelled only by
 * a manager, an admin or a superadmin, with the cancel reason every cancel needs.
 */
export function cancelInvoicedRefusal(role: string, invoiced: boolean): string | null {
  return invoiced && !isDetailsManager(role) ? "This shipment is invoiced: only a manager can cancel it" : null;
}

/** Invoicing could not be asked whether the job has an open invoice (mock test council n36). */
export const INVOICED_UNCHECKED = "Whether the job is invoiced could not be checked: try again or ask a manager";

/** A user taking Invoicing Status off Invoiced while an invoice of the job is open (mock test council n35). */
export const INVOICED_STATUS_LOCKED = "This shipment has an open invoice: only a manager can move its Invoicing Status away from Invoiced";

/** Nobody, a manager neither, takes Invoicing Status off Invoiced while all the charges are on open invoices (owner's decision, 29 Dec 2026). */
export const INVOICED_STATUS_KEPT = "All charges of this shipment are on an open invoice: its Invoicing Status stays Invoiced. Credit the invoice first";

/** Invoicing did not answer whether all the charges are invoiced: for everyone, a manager too. */
export const CHARGES_UNCHECKED = "Whether all charges of this shipment are invoiced could not be checked, so its Invoicing Status was not changed: try again in a moment";

/** Whether the write takes Invoicing Status off Invoiced: it reads Invoiced and the write sets something else. */
export const leavesInvoicedStatus = (before: string | null | undefined, data: { invoicingStatus?: string | null }): boolean =>
  "invoicingStatus" in data && isInvoicedStatus(before) && !isInvoicedStatus(data.invoicingStatus);

// "2026-11-19" → "19.11.2026", as the screens write a day.
const shownDay = (day: string) => day.replace(/^(\d{4})-(\d{2})-(\d{2})$/, "$3.$2.$1");

/** The release dates of a shipment (its own release), by the names a refusal gives them. */
export const BL_DATES = { originalsReceivedDate: "Originals Received", telexReleaseReceivedDate: "Telex Release Received", deliveryOrderDate: "Delivery Order" } as const;
/** The same dates on a master job: the carrier's release, named as its page names it (web master-jobs/_lib/fieldLabels RELEASE_ROWS). */
export const CARRIER_BL_DATES = { originalsReceivedDate: "Carrier's Originals Received", telexReleaseReceivedDate: "Carrier's Telex Release", deliveryOrderDate: "Carrier's Delivery Order" } as const;
export const BL_DATE_FIELDS = Object.keys(BL_DATES) as (keyof typeof BL_DATES)[];

/**
 * Why this B/L date may not be saved, or null when it may (council finding m24): Originals Received,
 * Telex Release Received and the Delivery Order record what has happened, so never a day after
 * `today` (the Prague business day). A day already stored is not asked again.
 */
export function blDateRefusal(label: string, day: string, stored: string | null | undefined, today: string): string | null {
  if (!day || day === (stored ?? "") || day <= today) return null;
  return `${label} can't be a day still to come: it says when it happened (today is ${shownDay(today)})`;
}

export { personEmail };

type People = { personInCharge?: string | null; holidayCover?: string | null };

/** Whether a role always may, so the user's e-mail needn't be looked up. */
export const isDetailsManager = (role: string): boolean => MANAGER_ROLES.includes(role);

/**
 * Why this user may not make this change to Approved By, or null when they may. Once the credit
 * check is approved, who approved it and when stands: only a manager, an admin or a superadmin may
 * delete or replace it, or change its date. The value sent back as it is passes, and an empty field
 * may still be filled.
 */
export function approvedByLockRefusal(
  existing: { creditCheck: string; approvedBy: string },
  data: { approvedBy?: string | null },
  role: string,
): string | null {
  if (isDetailsManager(role) || !("approvedBy" in data)) return null;
  if (!isCreditApproved(existing.creditCheck) || !existing.approvedBy.trim()) return null;
  if ((data.approvedBy ?? "").trim() === existing.approvedBy.trim()) return null;
  return "The credit check is approved: only a manager can change or delete Approved By";
}

/**
 * Why this user may not make this change to the credit check, or null when they may. Once it is
 * approved, only a manager, an admin or a superadmin may take it back. Otherwise a user could move
 * it off Green and so open Approved By to deleting (approvedByLockRefusal).
 */
export function creditCheckLockRefusal(existing: { creditCheck: string }, data: { creditCheck?: string | null }, role: string): string | null {
  if (isDetailsManager(role) || !("creditCheck" in data)) return null;
  if (!isCreditApproved(existing.creditCheck) || isCreditApproved(data.creditCheck)) return null;
  return "The credit check is approved: only a manager can change it";
}

type WarehouseDates = { warehouseReceivedDate?: string | null; warehouseReleasedDate?: string | null };

/** Why a person can't type the warehouse dates: the warehouse sets them at its gate, where the checks on a receipt and a release are made. */
export const WAREHOUSE_DATES_BY_WAREHOUSE = "Warehouse Received and Released are set by the warehouse at the gate";

const WAREHOUSE_DATE_KEYS = ["warehouseReceivedDate", "warehouseReleasedDate"] as const;

/** Whether a save changes the job's Warehouse Received or Warehouse Released day. A day sent back as it is stored is no change. */
export function changesWarehouseDates(existing: WarehouseDates, data: Record<string, unknown>): boolean {
  return WAREHOUSE_DATE_KEYS.some((key) => key in data && dayOf(data[key]) !== dayOf(existing[key]));
}

/**
 * Why a person may not make this change, or null when they may (owner decision, 16 Dec 2026): only the warehouse
 * writes the two dates, for every job. ETA Warehouse is the plan and stays editable. The warehouse's own delivery
 * (the gate's outbox, an app write with no role) is never asked.
 */
export const warehouseDatesRefusal = (existing: WarehouseDates, data: Record<string, unknown>): string | null =>
  changesWarehouseDates(existing, data) ? WAREHOUSE_DATES_BY_WAREHOUSE : null;

/**
 * Why a person may not make this company the shipment's Customer, or null when they may: the Customer is a
 * company with the customer role, shown as "Direct Account" (K13), so a supplier is not made one by a pick. A shipment created from a
 * quote takes the quote's customer, which a manager may have approved as a supplier (Sales → Managers → Company approval).
 */
export function customerRoleRefusal(company: { companyName: string; roles: readonly string[] }): string | null {
  return company.roles.includes("customer") ? null : `Not a customer: ${company.companyName} has no Direct Account role in the Customer Database`;
}

/** Whether this user-level person may change the details: they are named, or nobody is. */
export function isOpenToPerson(shipment: People, email: string): boolean {
  const named = [shipment.personInCharge, shipment.holidayCover].map(personEmail).filter(Boolean);
  if (named.length === 0) return true;
  const mine = email.trim().toLowerCase();
  return !!mine && named.includes(mine);
}

/** Whether an edit touches anything beyond the departments' own fields. */
export const touchesDetails = (data: object): boolean =>
  Object.entries(data).some(([key, value]) => value !== undefined && !DEPARTMENT_FIELDS.has(key));
