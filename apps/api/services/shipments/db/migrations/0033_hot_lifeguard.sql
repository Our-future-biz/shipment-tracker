CREATE TABLE "co_loading_filler_call" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"called_by_id" uuid,
	"called_by_name" text DEFAULT '' NOT NULL,
	"called_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "shipment_customer_notice" DROP CONSTRAINT "shipment_customer_notice_kind_check";--> statement-breakpoint
ALTER TABLE "co_loading_sailing_shipment" ADD COLUMN "to_confirm" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "co_loading_service" ADD COLUMN "deliver_to" text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE INDEX "co_loading_filler_call_company_id_idx" ON "co_loading_filler_call" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "co_loading_filler_call_service_idx" ON "co_loading_filler_call" USING btree ("company_id","service_id","called_at");--> statement-breakpoint
ALTER TABLE "shipment_customer_notice" ADD CONSTRAINT "shipment_customer_notice_kind_check" CHECK ("shipment_customer_notice"."kind" IN ('status', 'arrival_notice', 'eta_change', 'delivery_advice', 'pod_sent', 'draft_sent', 'bl_provided', 'sailed', 'rolled', 'left_behind', 'dates_changed', 'booking_confirmed'));