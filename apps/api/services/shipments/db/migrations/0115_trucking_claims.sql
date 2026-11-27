-- Owl Council 3, D15: a claim against a haulier decided in Trucking is filed in its job's claims file as a
-- claim on costs, once per Trucking exception (a deleted one included): the exception and the haulier.
ALTER TABLE "shipment_claim" ADD COLUMN IF NOT EXISTS "trucking_exception_id" uuid;--> statement-breakpoint
ALTER TABLE "shipment_claim" ADD COLUMN IF NOT EXISTS "haulier_customer_id" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "shipment_claim_trucking_exception_unique" ON "shipment_claim" USING btree ("company_id","trucking_exception_id") WHERE trucking_exception_id IS NOT NULL;
