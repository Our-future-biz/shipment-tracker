import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { supplierInvoiceKeys } from "./supplierInvoiceKeys";
import { truckingKeys } from "./truckingKeys";
import { invalidateShipmentCustomerViews, invalidateShipmentDerivedViews } from "./useShipments";
import { invalidateInvoicingDerived } from "./useInvoiceQueue";
import { receivableKeys } from "./useReceivables";
import { gateKeys, sectionKeys } from "./warehouseKeys";

// Trucking writes reach other modules on the server: the job's dates, plate and status, its costs,
// the billing queue, the customer's rollups, and (through an outbox) the warehouse gate rows and
// pick-up legs. Everything that shows those is read again after a trucking write. Each write's list
// is a plain function, tested in truckingRefresh.test.ts.

/** The warehouse rows Trucking fills arrive through an outbox, a moment after the write answers. */
export const OUTBOX_SETTLE_MS = 2500;

/**
 * The bell's figure of Trucking → Managers → Approvals is on every page for every manager: a write leaves it stale - it is
 * read again on the bell's own five-minute beat, or when the bell is shown anew (the window coming back reads nothing:
 * Providers turns refetchOnWindowFocus off) - and never asks the eight queues at once.
 */
export const markApprovalsBellStale = (queryClient: QueryClient) => queryClient.invalidateQueries({ queryKey: truckingKeys.managersApprovalsBell(), refetchType: "none" });

/** The Approvals tab is read again at once where it is open; the bell's figure is only left stale. */
export const invalidateTruckingApprovals = (queryClient: QueryClient) => Promise.all([queryClient.invalidateQueries({ queryKey: truckingKeys.managersApprovals() }), markApprovalsBellStale(queryClient)]);

/** Every list below can move what waits for a manager, so each leaves the bell's figure stale as well. */
const invalidateAll = (queryClient: QueryClient, keys: readonly QueryKey[]) => Promise.all([...keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })), markApprovalsBellStale(queryClient)]);

function invalidateWarehouse(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: gateKeys.all });
  void queryClient.invalidateQueries({ queryKey: sectionKeys.all });
}

/** What a consignment, trip or haulier-invoice change moves besides the job's own views (below). */
export const TRUCKING_WRITE_KEYS: readonly QueryKey[] = [
  truckingKeys.consignments(),
  truckingKeys.trips(),
  truckingKeys.planning(),
  // An open invoice's holds and its candidates follow the trips: a POD checked, a claim, a cancellation charge.
  truckingKeys.haulierInvoices(),
  // Month-end: the haulier costs to accrue, the PODs still out and the 13 weeks are worked out from the trips.
  truckingKeys.reports(),
  // The bell is worked out live from the trips' orders.
  truckingKeys.bell(),
  // Accounts Payable lists the haulier invoices, credit notes, "Do not pay yet" and Trucking's Expected rows.
  supplierInvoiceKeys.all,
  ["shipments"],
  ["invoicing"],
];

/** Everything a consignment, trip or haulier-invoice change can move. */
export function invalidateAfterTruckingWrite(queryClient: QueryClient): Promise<unknown> {
  invalidateShipmentDerivedViews(queryClient);
  invalidateShipmentCustomerViews(queryClient);
  invalidateInvoicingDerived(queryClient);
  invalidateWarehouse(queryClient);
  // Once more after the outbox delivered to Warehouse.
  setTimeout(() => invalidateWarehouse(queryClient), OUTBOX_SETTLE_MS);
  return invalidateAll(queryClient, TRUCKING_WRITE_KEYS);
}

/**
 * The bank statements, the list and each one (useReceivableTools' receivableToolKeys.bankStatements, spelled here as
 * that file imports this one): their money out says what Trucking has as paid or approved, worked out at each read.
 */
const BANK_STATEMENTS: QueryKey = [...receivableKeys.all, "bank-statements"];

/**
 * A haulier invoice or credit note entered, approved, rejected, paid or marked for Pohoda: the real cost lands on the
 * jobs (all of the above), the haulier's What we owe in the Customer Database moves, and so does what the bank
 * statements say of their money out. Those are only marked stale - read again when next shown - as a statement asks
 * Trucking about every entry, and the statement's own writes read it again themselves (useBankEntryActions).
 */
export function invalidateAfterHaulierInvoiceWrite(queryClient: QueryClient): Promise<unknown> {
  return Promise.all([
    invalidateAfterTruckingWrite(queryClient),
    queryClient.invalidateQueries({ queryKey: ["supplier-costs"] }),
    queryClient.invalidateQueries({ queryKey: BANK_STATEMENTS, refetchType: "none" }),
  ]);
}

/** An export to Pohoda marks its documents exported: they leave the month-end accrual, and every Trucking list says so. */
export const POHODA_EXPORT_KEYS: readonly QueryKey[] = [truckingKeys.all, supplierInvoiceKeys.all];

export const invalidateAfterPohodaExport = (queryClient: QueryClient) => invalidateAll(queryClient, POHODA_EXPORT_KEYS);

/** The setup checklist reads the settings, the fuel index, the hauliers and their approvals: each save of those reads it again. */
export const invalidateGoChecklist = (queryClient: QueryClient) => queryClient.invalidateQueries({ queryKey: truckingKeys.goChecklist() });

/** "Clear now" takes the contacts and drivers out of old bookings and trips: those are read again, and the checklist. */
export const RETENTION_RUN_KEYS: readonly QueryKey[] = [truckingKeys.consignments(), truckingKeys.trips(), truckingKeys.goChecklist()];

export const invalidateAfterRetentionRun = (queryClient: QueryClient) => invalidateAll(queryClient, RETENTION_RUN_KEYS);

/** A haulier's profile, block, certificate or approval changed: its status is on the list, and the setup checklist counts the hauliers. */
export const haulierChangeKeys = (): readonly QueryKey[] => [truckingKeys.haulierList(), truckingKeys.goChecklist(), truckingKeys.managersApprovals(), truckingKeys.managersHauliers()];

/**
 * "Check the VAT register now" saves the haulier's supplier terms in the Customer Database (unreliable or not, the
 * published accounts, the day checked): the company, the lists, its What we owe and its invoices' blocks move with it.
 */
export const haulierVatCheckKeys = (customerId: string): readonly QueryKey[] => [
  ...haulierChangeKeys(),
  ["customer", customerId],
  ["customers"],
  ["supplier-costs", customerId],
  truckingKeys.haulierInvoices(),
  truckingKeys.managersMoney(),
  supplierInvoiceKeys.all,
];

export const invalidateAfterHaulierChange = (queryClient: QueryClient) => invalidateAll(queryClient, haulierChangeKeys());

export const invalidateAfterHaulierVatCheck = (queryClient: QueryClient, customerId: string) => invalidateAll(queryClient, haulierVatCheckKeys(customerId));

/**
 * A company's sanctions screening recorded in the Customer Database: Trucking reads it (Owl Council 3, step 5 part 3) -
 * a match blocks the haulier's trips and orders and holds its invoices, and Needs attention says who is not screened.
 */
export const SCREENING_TRUCKING_KEYS: readonly QueryKey[] = [truckingKeys.hauliers(), truckingKeys.consignments(), truckingKeys.trips(), truckingKeys.haulierInvoices(), supplierInvoiceKeys.all];
