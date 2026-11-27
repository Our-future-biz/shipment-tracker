-- Owl Council 3, S5: a damage or shortage recorded in Trucking opens a cargo claim on its job (or is added to the
-- job's open one): the exception a claim was opened by, one claim each, ever.
ALTER TABLE "shipment_claim" ADD COLUMN IF NOT EXISTS "trucking_cargo_exception_id" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "shipment_claim_trucking_cargo_exception_unique" ON "shipment_claim" USING btree ("company_id","trucking_cargo_exception_id") WHERE trucking_cargo_exception_id IS NOT NULL;
