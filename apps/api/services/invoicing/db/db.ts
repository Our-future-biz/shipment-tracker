import { SQLDatabase } from "encore.dev/storage/sqldb";
import { drizzle } from "drizzle-orm/node-postgres";
import { servicePool } from "../../../lib/db/pool";
import * as invoiceCostSchema from "../schemas/invoiceCost.schema";
import * as invoiceAdditionalChargeSchema from "../schemas/invoiceAdditionalCharge.schema";
import * as billingSettingsSchema from "../schemas/billingSettings.schema";
import * as billingOverrideSchema from "../schemas/billingOverride.schema";
import * as generatedInvoiceSchema from "../schemas/generatedInvoice.schema";
import * as invoiceSellingCostSchema from "../schemas/invoiceSellingCost.schema";
import * as exchangeRateSchema from "../schemas/exchangeRate.schema";
import * as customsInvoiceSchema from "../schemas/customsInvoice.schema";
import * as invoiceProfileSchema from "../schemas/invoiceProfile.schema";
import * as invoiceSchema from "../schemas/invoice.schema";
import * as invoiceFollowupOutboxSchema from "../schemas/invoiceFollowupOutbox.schema";
import * as masterJobCostSchema from "../schemas/masterJobCost.schema";
import * as masterJobContainerRenameSchema from "../schemas/masterJobContainerRename.schema";
import * as sellingAmountRequestSchema from "../schemas/sellingAmountRequest.schema";

export const DB = new SQLDatabase("invoicing", {
  migrations: { path: "migrations", source: "drizzle" },
});

const pool = servicePool(DB.connectionString);

export const db = drizzle(pool, {
  schema: {
    ...invoiceCostSchema,
    ...invoiceAdditionalChargeSchema,
    ...billingSettingsSchema,
    ...billingOverrideSchema,
    ...generatedInvoiceSchema,
    ...invoiceSellingCostSchema,
    ...exchangeRateSchema,
    ...customsInvoiceSchema,
    ...invoiceProfileSchema,
    ...invoiceSchema,
    ...invoiceFollowupOutboxSchema,
    ...masterJobCostSchema,
    ...masterJobContainerRenameSchema,
    ...sellingAmountRequestSchema,
  },
});
