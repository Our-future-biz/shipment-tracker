import { SQLDatabase } from "encore.dev/storage/sqldb";
import { drizzle } from "drizzle-orm/node-postgres";
import { APIError } from "encore.dev/api";
import { servicePool } from "../../../lib/db/pool";
import { isDeadlock } from "../../../lib/db/errors";
import * as truckingSettingsSchema from "../schemas/truckingSettings.schema";
import * as truckingHaulierSchema from "../schemas/truckingHaulier.schema";
import * as truckingEventSchema from "../schemas/truckingEvent.schema";
import * as truckingTariffSchema from "../schemas/truckingTariff.schema";
import * as truckingFuelIndexSchema from "../schemas/truckingFuelIndex.schema";
import * as truckingConsignmentSchema from "../schemas/truckingConsignment.schema";
import * as truckingOutboxSchema from "../schemas/truckingOutbox.schema";
import * as haulierInvoiceSchema from "../schemas/haulierInvoice.schema";
import * as avizaceSchema from "../schemas/avizace.schema";
import * as internalSchema from "../schemas/internal.schema";
import * as accrualMonthSchema from "../schemas/accrualMonth.schema";
import * as rateGapSchema from "../schemas/rateGap.schema";
import * as rateGapDaySchema from "../schemas/rateGapDay.schema";
import * as truckingVatRunSchema from "../schemas/truckingVatRun.schema";
import * as portalSchema from "../schemas/portal.schema";
import * as truckingApprovalNoteSchema from "../schemas/truckingApprovalNote.schema";
import * as truckingBellSchema from "../schemas/truckingBell.schema";
import * as truckingRetentionRunSchema from "../schemas/truckingRetentionRun.schema";
import * as paymentTrackingSchema from "../schemas/paymentTracking.schema";

export const DB = new SQLDatabase("trucking", {
  migrations: { path: "migrations", source: "drizzle" },
});

const pool = servicePool(DB.connectionString, { compileQueries: false });

export const db = drizzle(pool, {
  schema: {
    ...truckingSettingsSchema,
    ...truckingHaulierSchema,
    ...truckingEventSchema,
    ...truckingTariffSchema,
    ...truckingFuelIndexSchema,
    ...truckingConsignmentSchema,
    ...truckingOutboxSchema,
    ...haulierInvoiceSchema,
    ...avizaceSchema,
    ...internalSchema,
    ...accrualMonthSchema,
    ...rateGapSchema,
    ...rateGapDaySchema,
    ...truckingVatRunSchema,
    ...portalSchema,
    ...truckingApprovalNoteSchema,
    ...truckingBellSchema,
    ...truckingRetentionRunSchema,
    ...paymentTrackingSchema,
  },
});

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** What a person is told when Postgres broke a deadlock by rolling their change back (nothing of it was written). */
export const SAME_MOMENT = "Changed by someone else at the same moment. Reload and try again.";

/**
 * Runs `work` in one transaction (services that write several tables and their event together).
 * The one lock order (services/lockOrder.ts) keeps two transactions from locking each other; should a pair
 * still do so, Postgres rolls one back (40P01) and that person gets a plain "reload and try again" instead of
 * a database error (Test Council S13-01) - the safety net, not the fix.
 */
export const inTx = <T>(work: (tx: Tx) => Promise<T>): Promise<T> =>
  db.transaction(work).catch((err: unknown) => {
    if (isDeadlock(err)) throw APIError.aborted(SAME_MOMENT, err instanceof Error ? err : undefined);
    throw err;
  });
