-- The company switch (Owl Council 3, T6 · D5): whether a company works in Trucking Concept, from which day, and
-- for which pilot people; set by a superadmin, every change kept. No row = Off (superadmins only, as before).
CREATE TABLE IF NOT EXISTS "trucking_switch" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"company_id" uuid NOT NULL,
	"mode" text DEFAULT 'off' NOT NULL,
	"cutover_day" text DEFAULT '' NOT NULL,
	"pilot_user_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_by" text DEFAULT '' NOT NULL,
	"events" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "trucking_switch_mode_check" CHECK ("trucking_switch"."mode" IN ('off', 'on'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trucking_switch_company_id_idx" ON "trucking_switch" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "trucking_switch_company_unique" ON "trucking_switch" USING btree ("company_id") WHERE deleted_at IS NULL;
