import { sql } from "drizzle-orm";
import type { db } from "../db/db";
import { invoiceNumberKey } from "../lib/invoiceLines";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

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
 * A supplier invoice number's lock, to the end of the transaction: two posts of one invoice wait for each other
 * even when they go to different shipments, so the second sees the first. Taken before any shipment's lock.
 */
export const supplierInvoiceNumberLock = (tx: Tx, companyId: string, invoiceNumber: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`supplier-invoice-number:${companyId}:${invoiceNumberKey(invoiceNumber)}`}))`);
