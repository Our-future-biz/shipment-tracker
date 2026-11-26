-- Owl Council 2, step 11 (S7): a service's days at sea and days to the hub, so a sailing shows its
-- ETA at the port of discharge and the day its cargo is available at the hub.
ALTER TABLE "co_loading_service" ADD COLUMN IF NOT EXISTS "transit_days" integer;--> statement-breakpoint
ALTER TABLE "co_loading_service" ADD COLUMN IF NOT EXISTS "hub_days" integer;
