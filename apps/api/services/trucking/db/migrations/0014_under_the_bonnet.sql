CREATE TABLE "trucking_job_run" (
	"job" text PRIMARY KEY NOT NULL,
	"watched_since" timestamp with time zone DEFAULT now() NOT NULL,
	"last_ok_at" timestamp with time zone,
	"last_failed_at" timestamp with time zone,
	"last_error" text DEFAULT '' NOT NULL,
	"told_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "trucking_consignment_in_work_idx" ON "trucking_consignment" USING btree ("company_id","pickup_date") WHERE status NOT IN ('READY_TO_BILL', 'CANCELLED') AND deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "trucking_consignment_notices_idx" ON "trucking_consignment" USING btree ("company_id") WHERE notices <> '[]'::jsonb AND deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "trucking_outbox_unsent_idx" ON "trucking_outbox" USING btree ("company_id","shipment_id") WHERE status IN ('pending', 'failed') AND deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "trucking_outbox_sent_idx" ON "trucking_outbox" USING btree ("company_id","sent_at") WHERE status = 'sent';