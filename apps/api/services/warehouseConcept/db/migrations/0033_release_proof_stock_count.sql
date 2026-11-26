-- Owl Council 2, step 11 part 3: who took the cargo at the WH release and an override that needs a second
-- person (C12) on the gate record, and a stock count of a zone on the floor (W13). Safe to run again.
CREATE TABLE IF NOT EXISTS "warehouse_stock_count" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"company_id" uuid NOT NULL,
	"zone" text DEFAULT '' NOT NULL,
	"started_by" text DEFAULT '' NOT NULL,
	"started_by_user_id" uuid,
	"expected" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"finished_at" timestamp with time zone,
	"finished_by" text DEFAULT '' NOT NULL,
	"places_corrected" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "warehouse_gate_movement" ADD COLUMN IF NOT EXISTS "override_request" jsonb;--> statement-breakpoint
ALTER TABLE "warehouse_gate_movement" ADD COLUMN IF NOT EXISTS "handover" jsonb;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "warehouse_stock_count_company_id_idx" ON "warehouse_stock_count" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "warehouse_stock_count_open_zone_unique" ON "warehouse_stock_count" USING btree ("company_id","zone") WHERE finished_at IS NULL AND deleted_at IS NULL;
