-- Owl Council 3, step 4 part 4 (M4 · H10, D11): the first promise kept (on-time is measured against
-- it), each later move with its reason and whether the customer was told, and a "haulier did not
-- come" exception naming the trip and haulier.
ALTER TABLE "trucking_exception" DROP CONSTRAINT IF EXISTS "trucking_exception_kind_check";--> statement-breakpoint
ALTER TABLE "trucking_exception" ADD COLUMN IF NOT EXISTS "trip_id" uuid;--> statement-breakpoint
ALTER TABLE "trucking_exception" ADD COLUMN IF NOT EXISTS "haulier_customer_id" uuid;--> statement-breakpoint
ALTER TABLE "trucking_consignment" ADD COLUMN IF NOT EXISTS "first_promised_date" date;--> statement-breakpoint
ALTER TABLE "trucking_consignment" ADD COLUMN IF NOT EXISTS "first_promised_time" text;--> statement-breakpoint
ALTER TABLE "trucking_consignment" ADD COLUMN IF NOT EXISTS "promise_changes" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "trucking_exception" ADD CONSTRAINT "trucking_exception_kind_check" CHECK ("trucking_exception"."kind" IN ('FAILED_DELIVERY', 'DAMAGE', 'SHORTAGE', 'OVERAGE', 'WAITING_TIME', 'REDELIVERY', 'NO_SHOW', 'OTHER'));--> statement-breakpoint
-- The promise each consignment holds now is taken as its first (its earlier ones were never kept):
-- FTL and Express fixed date always, LTL once the gate-in made it final.
UPDATE "trucking_consignment" SET "first_promised_date" = "promised_date", "first_promised_time" = "promised_time"
  WHERE "first_promised_date" IS NULL AND "promised_date" IS NOT NULL AND ("scope" <> 'LTL' OR "service_level" = 'EXP_FIXED' OR "promised_final");
