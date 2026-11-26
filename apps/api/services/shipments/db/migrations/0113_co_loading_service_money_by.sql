-- Co-Loading Concept: who last saved a service's money settings (its default box costs and its
-- minimum earning per W/M), and when. Owl Council 2, F11.
-- Safe to run again: the local databases are shared by every branch.
ALTER TABLE "co_loading_service" ADD COLUMN IF NOT EXISTS "money_updated_by_name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "co_loading_service" ADD COLUMN IF NOT EXISTS "money_updated_at" timestamp with time zone;
