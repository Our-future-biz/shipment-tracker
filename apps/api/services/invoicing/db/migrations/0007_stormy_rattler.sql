ALTER TABLE "invoice_cost" ADD COLUMN "collected_selling_id" uuid;--> statement-breakpoint
ALTER TABLE "invoice_cost" ADD COLUMN "source_agent_ref" text;--> statement-breakpoint
ALTER TABLE "invoice_selling_cost" ADD COLUMN "collect" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice_selling_cost" ADD COLUMN "collect_for" uuid;--> statement-breakpoint
ALTER TABLE "invoice_selling_cost" ADD COLUMN "agent_charge" jsonb;--> statement-breakpoint
ALTER TABLE "invoice_selling_cost" ADD COLUMN "agent_changed_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_cost_collected_selling_idx" ON "invoice_cost" USING btree ("company_id","collected_selling_id") WHERE collected_selling_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_cost_agent_ref_idx" ON "invoice_cost" USING btree ("company_id","source_agent_ref") WHERE source_agent_ref IS NOT NULL;--> statement-breakpoint
-- The collectables of handling agents' bookings from before this column: known by the words the app gave them. Ticked, as
-- they are billed now, on an invoice of their own; whom they are for is filled in by Shipments' outbox (0025 there).
UPDATE "invoice_selling_cost" SET "collect" = true, "invoice" = true WHERE "source_agent_ref" IS NOT NULL AND "description" LIKE 'Collect for agent: %';
