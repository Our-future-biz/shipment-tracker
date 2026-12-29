CREATE TABLE "co_loading_change" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"service_id" uuid,
	"kind" text NOT NULL,
	"old_value" text DEFAULT '' NOT NULL,
	"new_value" text DEFAULT '' NOT NULL,
	"changed_by_id" uuid,
	"changed_by_name" text DEFAULT '' NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "co_loading_sailing" ADD COLUMN "left_planning_pct" integer;--> statement-breakpoint
ALTER TABLE "co_loading_sailing" ADD COLUMN "left_inland_weight_kg" integer;--> statement-breakpoint
CREATE INDEX "co_loading_change_service_idx" ON "co_loading_change" USING btree ("company_id","service_id","changed_at");--> statement-breakpoint
-- The sailings that have left already keep the figures they are measured by today: what they left with was never kept.
UPDATE "co_loading_sailing" s SET
	"left_planning_pct" = COALESCE((SELECT c."planning_volume_pct" FROM "co_loading_setting" c WHERE c."company_id" = s."company_id"), 85),
	"left_inland_weight_kg" = (SELECT v."inland_weight_kg" FROM "co_loading_service" v WHERE v."id" = s."service_id" AND v."company_id" = s."company_id")
WHERE s."stage" IN ('departed', 'arrived', 'devanned');
