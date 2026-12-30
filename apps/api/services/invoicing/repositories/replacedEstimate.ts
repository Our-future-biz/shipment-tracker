import { sql } from "drizzle-orm";
import { invoiceCostTable as c } from "../schemas/invoiceCost.schema";

/**
 * A buying line that still waits for a cost: not a quote's estimate whose charge the master job has brought at its real
 * cost (lib/jobCostTotals replacedEstimates, the same rule - charges are stored by their code, "other" is told apart by
 * its description, and a credit brings none). Its invoice is the master job's, so no supplier's is expected for it.
 */
export const NOT_REPLACED = sql`NOT (${c.sourceQuoteNumber} <> '' AND ${c.sourceMasterJobRef} IS NULL AND ${c.realAmount} IS NULL AND ${c.category} <> '' AND EXISTS (
  SELECT 1 FROM invoice_cost box WHERE box.company_id = ${c.companyId} AND box.shipment_id = ${c.shipmentId} AND box.deleted_at IS NULL
    AND box.source_master_job_ref IS NOT NULL AND box.real_amount >= 0 AND box.category = ${c.category}
    AND (box.category <> 'other' OR lower(btrim(box.description)) = lower(btrim(${c.description})))))`;
