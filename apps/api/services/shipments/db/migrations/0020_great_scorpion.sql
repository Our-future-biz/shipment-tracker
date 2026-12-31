ALTER TABLE "co_loading_agent_act" ALTER COLUMN "sailing_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "co_loading_agent_act" ADD COLUMN "to_sailing_id" uuid;--> statement-breakpoint
ALTER TABLE "co_loading_agent_act" ADD COLUMN "agent_customer_id" uuid;--> statement-breakpoint
ALTER TABLE "co_loading_agent_act" ADD COLUMN "side" text DEFAULT 'agent' NOT NULL;--> statement-breakpoint
ALTER TABLE "co_loading_agent_act" ADD COLUMN "did" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "co_loading_agent_act" ADD COLUMN "agent_text" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "co_loading_agent_act" ADD COLUMN "by_id" uuid;--> statement-breakpoint
ALTER TABLE "co_loading_agent_cargo" ADD COLUMN "our_note" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "co_loading_agent_cargo" ADD COLUMN "our_note_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "co_loading_agent_cargo" ADD COLUMN "hold_reason" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "co_loading_agent_cargo" ADD COLUMN "hold_note" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "co_loading_agent_cargo" ADD COLUMN "hold_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "co_loading_sailing_shipment" ADD COLUMN "short_reason" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "co_loading_sailing_shipment" ADD COLUMN "short_note" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "co_loading_sailing_shipment" ADD COLUMN "loaded_colli" integer;--> statement-breakpoint
ALTER TABLE "co_loading_service" ADD COLUMN "coordinator_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
CREATE INDEX "co_loading_agent_act_sailing_idx" ON "co_loading_agent_act" USING btree ("company_id","sailing_id");--> statement-breakpoint
CREATE INDEX "co_loading_agent_act_agent_idx" ON "co_loading_agent_act" USING btree ("company_id","agent_customer_id","at");--> statement-breakpoint
ALTER TABLE "co_loading_agent_act" ADD CONSTRAINT "co_loading_agent_act_side_check" CHECK ("co_loading_agent_act"."side" IN ('agent', 'ours'));