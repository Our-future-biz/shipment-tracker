-- Money for a truck that did not run as booked (Owl Council 3, R7 · H6): a cancelled trip's charges and
-- a return after loading, and the booking a cancelled trip carried.
ALTER TABLE "trucking_consignment" ADD COLUMN IF NOT EXISTS "returned" jsonb;--> statement-breakpoint
ALTER TABLE "trucking_trip" ADD COLUMN IF NOT EXISTS "charges" jsonb;--> statement-breakpoint
ALTER TABLE "trucking_trip" ADD COLUMN IF NOT EXISTS "cancelled_consignment_id" uuid;
