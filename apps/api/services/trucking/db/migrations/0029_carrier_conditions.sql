-- Owl Council 3, step 5 part 4 (C5 · H8, D27): our own carrier conditions in the settings (versioned,
-- empty until a manager pastes the lawyer's text) and the haulier's acceptance kept on the trip.
ALTER TABLE "trucking_trip" ADD COLUMN IF NOT EXISTS "conditions_accepted" jsonb;--> statement-breakpoint
ALTER TABLE "trucking_settings" ADD COLUMN IF NOT EXISTS "carrier_conditions" jsonb DEFAULT '{"text":"","version":0,"savedAt":null,"savedBy":""}'::jsonb NOT NULL;
