ALTER TABLE "co_loading_agent_act" ADD COLUMN "dangerous" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "co_loading_agent_booking" ADD COLUMN "adr_proper_name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "co_loading_agent_booking" ADD COLUMN "adr_packing_group" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "co_loading_agent_booking" ADD COLUMN "dangerous_stated" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "co_loading_agent_cargo" ADD COLUMN "adr_proper_name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "co_loading_agent_cargo" ADD COLUMN "adr_packing_group" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "co_loading_agent_cargo" ADD COLUMN "dangerous_stated" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "co_loading_agent_cargo" ADD COLUMN "measured" jsonb;--> statement-breakpoint
ALTER TABLE "co_loading_agent_cargo" ADD COLUMN "measured_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "co_loading_agent_cargo" ADD COLUMN "damage_note" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "co_loading_agent_cargo" ADD COLUMN "accepted" jsonb;--> statement-breakpoint
ALTER TABLE "co_loading_agent_cargo" ADD COLUMN "accepted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "co_loading_agent_cargo" ADD COLUMN "accepted_by_name" text DEFAULT '' NOT NULL;