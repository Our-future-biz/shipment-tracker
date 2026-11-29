-- A haulier invoice's gross as printed (Test Council S6-06): a Czech invoice's total is often rounded to whole crowns,
-- so it may be off its net plus VAT by up to 50 haléř. The entry let such a total through and this check refused the
-- save (a 500, the stored copy removed): it now allows the rounding the entry allows. Safe to run twice.
ALTER TABLE "trucking_haulier_invoice" DROP CONSTRAINT IF EXISTS "trucking_haulier_invoice_gross_check";--> statement-breakpoint
ALTER TABLE "trucking_haulier_invoice" ADD CONSTRAINT "trucking_haulier_invoice_gross_check" CHECK (abs("trucking_haulier_invoice"."total_gross" - "trucking_haulier_invoice"."total_net" - "trucking_haulier_invoice"."vat_amount") <= 0.50);
