-- Co-Loading Concept: where each shipment stands in its box, marked by hand (booked, in hub, loaded,
-- short-shipped), and whether it was dangerous goods on the day it was linked. Owl Council 2, L1 and C10.
-- A sailing already set to Departed or later counted every linked shipment as sailed: those keep
-- that, marked loaded by nobody. A mark a person set is never written over.
-- Safe to run again: the local databases are shared by every branch.
ALTER TABLE "co_loading_sailing_shipment" ADD COLUMN IF NOT EXISTS "load_state" text DEFAULT 'booked' NOT NULL;--> statement-breakpoint
ALTER TABLE "co_loading_sailing_shipment" ADD COLUMN IF NOT EXISTS "load_state_by_name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "co_loading_sailing_shipment" ADD COLUMN IF NOT EXISTS "load_state_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "co_loading_sailing_shipment" ADD COLUMN IF NOT EXISTS "dangerous_at_link" boolean;--> statement-breakpoint
ALTER TABLE "co_loading_sailing_shipment" ADD COLUMN IF NOT EXISTS "dangerous_told_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "co_loading_sailing_shipment" DROP CONSTRAINT IF EXISTS "co_loading_sailing_shipment_load_state_check";--> statement-breakpoint
ALTER TABLE "co_loading_sailing_shipment" ADD CONSTRAINT "co_loading_sailing_shipment_load_state_check" CHECK ("co_loading_sailing_shipment"."load_state" IN ('booked', 'in_hub', 'loaded', 'short_shipped'));--> statement-breakpoint
UPDATE "co_loading_sailing_shipment" AS l SET "load_state" = 'loaded'
FROM "co_loading_sailing" AS s
WHERE s."id" = l."sailing_id" AND s."company_id" = l."company_id" AND s."stage" IN ('departed', 'arrived', 'devanned')
  AND l."deleted_at" IS NULL AND l."load_state" = 'booked' AND l."load_state_at" IS NULL;
