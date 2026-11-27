-- What we pay a haulier on top of its price, decided on delivery exceptions (Owl Council 3, R8), and what
-- a manager did with an invoice above its expected cost on approval (F8).
ALTER TABLE "trucking_trip" ADD COLUMN IF NOT EXISTS "extras" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "trucking_exception" ADD COLUMN IF NOT EXISTS "haulier_extra" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "trucking_exception" ADD COLUMN IF NOT EXISTS "haulier_extra_currency" text;--> statement-breakpoint
ALTER TABLE "trucking_exception" ADD COLUMN IF NOT EXISTS "haulier_extra_trip_id" uuid;--> statement-breakpoint
ALTER TABLE "trucking_haulier_invoice" ADD COLUMN IF NOT EXISTS "difference_decision" jsonb;
