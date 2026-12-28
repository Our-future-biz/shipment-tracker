import { sql } from "drizzle-orm";
import type { db } from "../db/db";
import { invoiceNumberKey } from "../lib/invoiceLines";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// THE ONE ORDER in which a transaction takes this service's locks on a job's billing. One that takes several takes
// them in this order, those of one kind on several shipments sorted by shipment id, and all of them before it writes
// its first row: two that meet then wait one for the other, never each for the other (a deadlock, a 500 for one).
//   1. master-job-costs:<master job>      the split processed, a shipment that left (masterJobCostRepository)
//   2. supplier-invoice-number:<number>   a supplier invoice posted (supplierInvoiceNumberLock)
//   3. billing-currency:<shipment>        shared; exclusive for the move of the currency (billingCurrencyLock)
//   4. import-quote:<shipment>            a quote's costs copied, a deleted line brought back (importQuoteLock)
//   5. invoice-number:<series>            an invoice, credit note or cancellation issued, a payment noted (lockSeries)
//   6. the invoice's own row              credited, cancelled, a request on it (lockInvoiceRow)
//   7. trucking-lines:<shipment>          a push and its real cost, selling written, invoiced or approved (truckingLinesLock)
//   8. supplier-invoice:<company>         Accounts Payable matching, deciding or paying an invoice (supplierInvoicesLock)
// A write may leave out those it doesn't need. 8 is last as a cost line's write takes an approval back in its own
// transaction, after its other locks (a posting holds 2, 3 and 7 then) and before its first row (supplierInvoiceService
// beforeLineChange `tx`): whoever holds 8 asks for none of the others.

// A shipment's billing currency follows a new customer only while nothing is on its billing yet
// (services/billingStart). The billing-currency lock keeps that look and the move together. A write that
// puts something on the billing - a buying or selling line, an additional charge, a customs line, an
// invoice - takes it shared in its own transaction before it writes, so such writes still go side by side.
// The move takes it alone for its look and its write (billingSettingsRepository withCurrencyLocked). A line
// is then either committed before the look, which sees it, or waits until the move has committed.
// A transaction takes it before the shipment's other locks (its trucking-lines lock, its invoice series),
// and it is never asked for on a second connection while the first holds a lock of the shipment
// (truckingLinesRepository withShipmentLock takes it for the work it runs): a write queued behind a move
// would otherwise wait on itself.
const keyOf = (companyId: string, shipmentId: string) => `billing-currency:${companyId}:${shipmentId}`;

/** The shipment's billing-currency lock, to the end of the transaction: shared for a write onto its billing, exclusive for the move. */
export const billingCurrencyLock = (tx: Tx, companyId: string, shipmentId: string, mode: "shared" | "exclusive") =>
  tx.execute(
    mode === "shared"
      ? sql`select pg_advisory_xact_lock_shared(hashtext(${keyOf(companyId, shipmentId)}))`
      : sql`select pg_advisory_xact_lock(hashtext(${keyOf(companyId, shipmentId)}))`,
  );

/**
 * The company's supplier invoices, to the end of the transaction: the lock Accounts Payable matches, decides and pays
 * them under (supplierInvoiceRepository sync, decide). Its payment is written on a master job's shares on every job
 * (sharesFollowPaid), so the split takes it too before it writes them. After every shipment's lock.
 */
export const supplierInvoicesLock = (tx: Tx, companyId: string) => tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`supplier-invoice:${companyId}`}))`);

/**
 * A supplier invoice number's lock, to the end of the transaction: two posts of one invoice wait for each other
 * even when they go to different shipments, so the second sees the first. Taken before any shipment's lock.
 */
export const supplierInvoiceNumberLock = (tx: Tx, companyId: string, invoiceNumber: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`supplier-invoice-number:${companyId}:${invoiceNumberKey(invoiceNumber)}`}))`);
