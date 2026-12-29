ALTER TABLE "co_loading_agent_booking" ADD COLUMN "decided_by_id" uuid;--> statement-breakpoint
ALTER TABLE "co_loading_agent_booking" ADD COLUMN "decided_by_name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "co_loading_agent_booking" ADD COLUMN "decided_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "co_loading_agent_booking" ADD COLUMN "decision_reason" text DEFAULT '' NOT NULL;