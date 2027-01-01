ALTER TABLE "co_loading_sailing" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "co_loading_sailing" ADD COLUMN "cancelled_by_name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "co_loading_sailing" ADD COLUMN "cancel_reason" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "co_loading_sailing_shipment" ADD COLUMN "rest_decision" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "co_loading_sailing_shipment" ADD COLUMN "rest_sailing_id" uuid;--> statement-breakpoint
ALTER TABLE "co_loading_sailing_shipment" ADD COLUMN "rest_note" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "co_loading_sailing_shipment" ADD COLUMN "rest_by_name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "co_loading_sailing_shipment" ADD COLUMN "rest_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "co_loading_setting" ADD COLUMN "checklist_import_due" jsonb;--> statement-breakpoint
ALTER TABLE "co_loading_setting" ADD COLUMN "checklist_export_due" jsonb;--> statement-breakpoint
CREATE INDEX "co_loading_sailing_cancelled_idx" ON "co_loading_sailing" USING btree ("company_id","service_id","cancelled_at") WHERE cancelled_at IS NOT NULL;--> statement-breakpoint
CREATE INDEX "co_loading_sailing_shipment_rest_idx" ON "co_loading_sailing_shipment" USING btree ("company_id","rest_sailing_id") WHERE rest_sailing_id IS NOT NULL AND deleted_at IS NULL;--> statement-breakpoint
ALTER TABLE "co_loading_sailing" ADD CONSTRAINT "co_loading_sailing_cancelled_check" CHECK ("co_loading_sailing"."cancelled_at" IS NULL OR "co_loading_sailing"."deleted_at" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "co_loading_sailing_shipment" ADD CONSTRAINT "co_loading_sailing_shipment_rest_check" CHECK ("co_loading_sailing_shipment"."rest_decision" IN ('', 'sailing', 'other_way', 'not_coming'));