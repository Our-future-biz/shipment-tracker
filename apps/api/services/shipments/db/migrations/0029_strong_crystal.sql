CREATE TABLE "co_loading_todo" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"sailing_id" uuid NOT NULL,
	"text" text NOT NULL,
	"by_id" uuid,
	"by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"done_by_id" uuid,
	"done_by_name" text DEFAULT '' NOT NULL,
	"done_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "shipment_customer_notice" DROP CONSTRAINT "shipment_customer_notice_kind_check";--> statement-breakpoint
CREATE INDEX "co_loading_todo_company_id_sailing_id_idx" ON "co_loading_todo" USING btree ("company_id","sailing_id");--> statement-breakpoint
ALTER TABLE "shipment_customer_notice" ADD CONSTRAINT "shipment_customer_notice_kind_check" CHECK ("shipment_customer_notice"."kind" IN ('status', 'arrival_notice', 'eta_change', 'delivery_advice', 'pod_sent', 'draft_sent', 'bl_provided', 'sailed', 'rolled', 'left_behind', 'dates_changed'));