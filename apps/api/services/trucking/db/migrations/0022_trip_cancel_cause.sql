-- Owl Council 3, step 4 part 1 (M2 · R6, D7): any dispatcher cancels a trip or swaps its haulier
-- before the pick-up, with the reason and its cause; HAULIER (the haulier let us down) counts on the
-- haulier's scorecard. Trips cancelled before this stay without a cause (never guessed).
ALTER TABLE "trucking_trip" ADD COLUMN IF NOT EXISTS "cancel_cause" text;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "trucking_trip" ADD CONSTRAINT "trucking_trip_cancel_cause_check" CHECK ("trucking_trip"."cancel_cause" IS NULL OR "trucking_trip"."cancel_cause" IN ('HAULIER', 'CUSTOMER', 'OURS', 'OTHER'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
