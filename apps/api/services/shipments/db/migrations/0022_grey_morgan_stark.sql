CREATE TABLE "co_loading_box_correction" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"company_id" uuid NOT NULL,
	"sailing_id" uuid NOT NULL,
	"agent_customer_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"text" text NOT NULL,
	"sent_by_id" uuid,
	"sent_by_name" text DEFAULT '' NOT NULL,
	"done_at" timestamp with time zone,
	"done_by_id" uuid,
	"done_by_name" text DEFAULT '' NOT NULL,
	"answer" text DEFAULT '' NOT NULL,
	CONSTRAINT "co_loading_box_correction_kind_check" CHECK ("co_loading_box_correction"."kind" IN ('seal', 'container', 'weight', 'left_behind', 'documents', 'other'))
);
--> statement-breakpoint
ALTER TABLE "co_loading_sailing" ADD COLUMN "agent_box" jsonb;--> statement-breakpoint
ALTER TABLE "co_loading_sailing" ADD COLUMN "agent_box_by_name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "co_loading_sailing" ADD COLUMN "agent_box_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "co_loading_service" ADD COLUMN "agent_manifest" boolean DEFAULT true NOT NULL;--> statement-breakpoint
CREATE INDEX "co_loading_box_correction_company_id_idx" ON "co_loading_box_correction" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "co_loading_box_correction_sailing_idx" ON "co_loading_box_correction" USING btree ("company_id","sailing_id");