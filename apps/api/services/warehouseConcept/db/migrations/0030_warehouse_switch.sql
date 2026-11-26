-- Owl Council 2, M6 / T2 / T5: the switch-over. One row per company says which warehouse it works in -
-- none is "live" - with the cut-over day and the history of its changes. Safe to run twice.
CREATE TABLE IF NOT EXISTS "warehouse_switch" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"company_id" uuid NOT NULL,
	"mode" text DEFAULT 'live' NOT NULL,
	"cutover_day" text DEFAULT '' NOT NULL,
	"updated_by" text DEFAULT '' NOT NULL,
	"events" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "warehouse_switch_mode_check" CHECK ("warehouse_switch"."mode" IN ('live', 'concept'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "warehouse_switch_company_id_idx" ON "warehouse_switch" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "warehouse_switch_company_unique" ON "warehouse_switch" USING btree ("company_id") WHERE deleted_at IS NULL;
