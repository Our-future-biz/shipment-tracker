-- Owl Council 2, step 9 (F5): a selling line accepted from a warehouse charge keeps the charge it
-- came from ("warehouse:<gate record id>:<charge>"), so the same charge is never added twice.
ALTER TABLE "invoice_selling_cost" ADD COLUMN IF NOT EXISTS "source_warehouse_ref" text;
