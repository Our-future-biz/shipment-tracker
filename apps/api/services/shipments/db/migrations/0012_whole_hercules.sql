CREATE TABLE "co_loading_agent_booking" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"company_id" uuid NOT NULL,
	"sailing_id" uuid NOT NULL,
	"agent_customer_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'waiting' NOT NULL,
	"shipment_id" uuid,
	"shipper" text DEFAULT '' NOT NULL,
	"consignee" text DEFAULT '' NOT NULL,
	"reference" text DEFAULT '' NOT NULL,
	"cargo_description" text DEFAULT '' NOT NULL,
	"colli" integer NOT NULL,
	"weight_kg" numeric(12, 1) NOT NULL,
	"volume_cbm" numeric(12, 3) NOT NULL,
	"dangerous" boolean DEFAULT false NOT NULL,
	"adr_un" text DEFAULT '' NOT NULL,
	"adr_class" text DEFAULT '' NOT NULL,
	"charges" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by_id" uuid,
	"created_by_name" text DEFAULT '' NOT NULL,
	CONSTRAINT "co_loading_agent_booking_kind_check" CHECK ("co_loading_agent_booking"."kind" IN ('nominated', 'routed')),
	CONSTRAINT "co_loading_agent_booking_status_check" CHECK ("co_loading_agent_booking"."status" IN ('waiting', 'accepted', 'refused', 'withdrawn'))
);
--> statement-breakpoint
CREATE INDEX "co_loading_agent_booking_company_id_idx" ON "co_loading_agent_booking" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "co_loading_agent_booking_sailing_idx" ON "co_loading_agent_booking" USING btree ("company_id","sailing_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "co_loading_agent_booking_one_shipment" ON "co_loading_agent_booking" USING btree ("company_id","shipment_id") WHERE status = 'waiting' AND deleted_at IS NULL;