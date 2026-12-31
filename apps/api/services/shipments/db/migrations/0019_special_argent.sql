CREATE TABLE "co_loading_agent_act" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	"sailing_id" uuid NOT NULL,
	"text" text NOT NULL,
	"shipment_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"by_name" text DEFAULT '' NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"seen_by" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "co_loading_agent_cargo" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"company_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	"agent_customer_id" uuid NOT NULL,
	"status" text NOT NULL,
	"shipment_id" uuid,
	"kind" text DEFAULT 'nominated' NOT NULL,
	"shipper" text DEFAULT '' NOT NULL,
	"consignee" text DEFAULT '' NOT NULL,
	"reference" text DEFAULT '' NOT NULL,
	"cargo_description" text DEFAULT '' NOT NULL,
	"colli" integer DEFAULT 0 NOT NULL,
	"weight_kg" numeric(12, 1) DEFAULT '0' NOT NULL,
	"volume_cbm" numeric(12, 3) DEFAULT '0' NOT NULL,
	"dangerous" boolean DEFAULT false NOT NULL,
	"adr_un" text DEFAULT '' NOT NULL,
	"adr_class" text DEFAULT '' NOT NULL,
	"charges" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"request_id" uuid,
	"asked_by_id" uuid,
	"asked_by_name" text DEFAULT '' NOT NULL,
	"decided_by_id" uuid,
	"decided_by_name" text DEFAULT '' NOT NULL,
	"decided_at" timestamp with time zone,
	"refused_reason" text DEFAULT '' NOT NULL,
	"received_on" date,
	"received_by_name" text DEFAULT '' NOT NULL,
	CONSTRAINT "co_loading_agent_cargo_kind_check" CHECK ("co_loading_agent_cargo"."kind" IN ('nominated', 'routed')),
	CONSTRAINT "co_loading_agent_cargo_status_check" CHECK ("co_loading_agent_cargo"."status" IN ('asked', 'confirmed', 'refused', 'withdrawn')),
	CONSTRAINT "co_loading_agent_cargo_shipment_check" CHECK ("co_loading_agent_cargo"."status" <> 'confirmed' OR "co_loading_agent_cargo"."shipment_id" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "co_loading_box_proposal" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"company_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	"agent_customer_id" uuid NOT NULL,
	"status" text DEFAULT 'waiting' NOT NULL,
	"vessel" text NOT NULL,
	"voyage" text DEFAULT '' NOT NULL,
	"pol" text NOT NULL,
	"pod" text NOT NULL,
	"hub" text NOT NULL,
	"container_type" text NOT NULL,
	"container_count" integer DEFAULT 1 NOT NULL,
	"cutoff_date" date,
	"departure_date" date,
	"note" text DEFAULT '' NOT NULL,
	"proposed_by_id" uuid,
	"proposed_by_name" text DEFAULT '' NOT NULL,
	"decided_by_id" uuid,
	"decided_by_name" text DEFAULT '' NOT NULL,
	"decided_at" timestamp with time zone,
	"refused_reason" text DEFAULT '' NOT NULL,
	"sailing_id" uuid,
	CONSTRAINT "co_loading_box_proposal_status_check" CHECK ("co_loading_box_proposal"."status" IN ('waiting', 'approved', 'refused', 'withdrawn'))
);
--> statement-breakpoint
CREATE INDEX "co_loading_agent_act_at_idx" ON "co_loading_agent_act" USING btree ("company_id","at");--> statement-breakpoint
CREATE INDEX "co_loading_agent_cargo_company_id_idx" ON "co_loading_agent_cargo" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "co_loading_agent_cargo_service_idx" ON "co_loading_agent_cargo" USING btree ("company_id","service_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "co_loading_agent_cargo_one_shipment" ON "co_loading_agent_cargo" USING btree ("company_id","shipment_id") WHERE status = 'confirmed' AND deleted_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "co_loading_agent_cargo_request" ON "co_loading_agent_cargo" USING btree ("company_id","agent_customer_id","request_id") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "co_loading_box_proposal_company_id_idx" ON "co_loading_box_proposal" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "co_loading_box_proposal_service_idx" ON "co_loading_box_proposal" USING btree ("company_id","service_id","status");