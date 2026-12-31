CREATE TABLE "co_loading_agent_file" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"company_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	"agent_customer_id" uuid NOT NULL,
	"sailing_id" uuid,
	"shipment_id" uuid,
	"kind" text NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"file_name" text NOT NULL,
	"file_type" text NOT NULL,
	"file_size" bigint NOT NULL,
	"sha256" text NOT NULL,
	"storage_key" text NOT NULL,
	"status" text DEFAULT 'waiting' NOT NULL,
	"asked_by_id" uuid,
	"asked_by_name" text DEFAULT '' NOT NULL,
	"decided_by_id" uuid,
	"decided_by_name" text DEFAULT '' NOT NULL,
	"decided_at" timestamp with time zone,
	"refused_reason" text DEFAULT '' NOT NULL,
	CONSTRAINT "co_loading_agent_file_status_check" CHECK ("co_loading_agent_file"."status" IN ('waiting', 'accepted', 'refused', 'withdrawn')),
	CONSTRAINT "co_loading_agent_file_of_check" CHECK ("co_loading_agent_file"."shipment_id" IS NOT NULL OR "co_loading_agent_file"."sailing_id" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "co_loading_agent_share" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"company_id" uuid NOT NULL,
	"agent_customer_id" uuid NOT NULL,
	"shipment_id" uuid,
	"master_job_id" uuid,
	"document_id" uuid NOT NULL,
	"shared_by_id" uuid,
	"shared_by_name" text DEFAULT '' NOT NULL,
	CONSTRAINT "co_loading_agent_share_of_check" CHECK (("co_loading_agent_share"."shipment_id" IS NULL) <> ("co_loading_agent_share"."master_job_id" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "master_job_document" ADD COLUMN "source_ref" text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE INDEX "co_loading_agent_file_company_id_idx" ON "co_loading_agent_file" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "co_loading_agent_file_service_idx" ON "co_loading_agent_file" USING btree ("company_id","service_id","status");--> statement-breakpoint
CREATE INDEX "co_loading_agent_file_agent_idx" ON "co_loading_agent_file" USING btree ("company_id","agent_customer_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "co_loading_agent_file_waiting_uq" ON "co_loading_agent_file" USING btree ("company_id","agent_customer_id",COALESCE("shipment_id", "sailing_id"),"kind","sha256") WHERE status = 'waiting' AND deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "co_loading_agent_share_company_id_idx" ON "co_loading_agent_share" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "co_loading_agent_share_agent_idx" ON "co_loading_agent_share" USING btree ("company_id","agent_customer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "co_loading_agent_share_live_uq" ON "co_loading_agent_share" USING btree ("company_id","agent_customer_id","document_id") WHERE deleted_at IS NULL;