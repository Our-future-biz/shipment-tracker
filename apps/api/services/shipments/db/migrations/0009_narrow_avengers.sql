DROP INDEX "co_loading_service_one_open_lane";--> statement-breakpoint
ALTER TABLE "co_loading_box_cost_change" ADD COLUMN "reason" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "co_loading_invoices_in" ADD COLUMN "lapsed_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "co_loading_service_one_open_lane" ON "co_loading_service" USING btree ("company_id",lower(trim("service_name")),"direction",(CASE WHEN "mode" IN ('sea_lcl', 'sea_fcl') THEN 'sea' ELSE "mode" END)) WHERE closed_at IS NULL AND deleted_at IS NULL;