CREATE TABLE "co_loading_agent_change" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"company_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	"agent_customer_id" uuid NOT NULL,
	"source" text NOT NULL,
	"source_id" uuid NOT NULL,
	"shipment_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'waiting' NOT NULL,
	"was" jsonb NOT NULL,
	"asked" jsonb,
	"note" text DEFAULT '' NOT NULL,
	"asked_by_id" uuid,
	"asked_by_name" text DEFAULT '' NOT NULL,
	"decided_by_id" uuid,
	"decided_by_name" text DEFAULT '' NOT NULL,
	"decided_at" timestamp with time zone,
	"refused_reason" text DEFAULT '' NOT NULL,
	CONSTRAINT "co_loading_agent_change_source_check" CHECK ("co_loading_agent_change"."source" IN ('booking', 'cargo')),
	CONSTRAINT "co_loading_agent_change_kind_check" CHECK ("co_loading_agent_change"."kind" IN ('change', 'cancel')),
	CONSTRAINT "co_loading_agent_change_status_check" CHECK ("co_loading_agent_change"."status" IN ('waiting', 'accepted', 'refused', 'withdrawn')),
	CONSTRAINT "co_loading_agent_change_asked_check" CHECK ("co_loading_agent_change"."kind" = 'cancel' OR "co_loading_agent_change"."asked" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "co_loading_agent_booking" ADD COLUMN "more" jsonb;--> statement-breakpoint
ALTER TABLE "co_loading_agent_cargo" ADD COLUMN "more" jsonb;--> statement-breakpoint
CREATE INDEX "co_loading_agent_change_company_id_idx" ON "co_loading_agent_change" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "co_loading_agent_change_service_idx" ON "co_loading_agent_change" USING btree ("company_id","service_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "co_loading_agent_change_one_waiting" ON "co_loading_agent_change" USING btree ("company_id","shipment_id") WHERE status = 'waiting' AND deleted_at IS NULL;