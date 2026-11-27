-- Owl Council 3, step 4 part 3 (R5 · S2): the Express hour kept on each consignment (printed on the
-- order and measured), and an FTL order changed after it was sent marked to be sent again.
ALTER TABLE "trucking_consignment" ADD COLUMN IF NOT EXISTS "promised_time" text;--> statement-breakpoint
ALTER TABLE "trucking_trip" ADD COLUMN IF NOT EXISTS "order_changed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "trucking_trip" ADD COLUMN IF NOT EXISTS "order_changes" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
-- The Express levels booked before keep the hour they were sold with (rateEngine: "by 10:00" / "by 12:00").
UPDATE "trucking_consignment" SET "promised_time" = '10:00' WHERE "service_level" = 'EXP_1000' AND "promised_time" IS NULL;--> statement-breakpoint
UPDATE "trucking_consignment" SET "promised_time" = '12:00' WHERE "service_level" = 'EXP_1200' AND "promised_time" IS NULL;
