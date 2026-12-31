CREATE TABLE "master_job_rename_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"company_id" uuid NOT NULL,
	"master_job_id" uuid NOT NULL,
	"renames" jsonb NOT NULL,
	"acting_user_id" text NOT NULL,
	"acting_role" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"locked_until" timestamp with time zone,
	"last_error" text DEFAULT '' NOT NULL,
	"sent_at" timestamp with time zone,
	CONSTRAINT "master_job_rename_outbox_status_check" CHECK ("master_job_rename_outbox"."status" IN ('pending', 'sent', 'failed', 'cancelled'))
);
--> statement-breakpoint
ALTER TABLE "co_loading_agent_booking" ADD COLUMN "request_id" uuid;--> statement-breakpoint
ALTER TABLE "master_job_rename_outbox" ADD CONSTRAINT "master_job_rename_outbox_master_job_fk" FOREIGN KEY ("master_job_id") REFERENCES "public"."master_job"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "master_job_rename_outbox_company_id_idx" ON "master_job_rename_outbox" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "master_job_rename_outbox_due_idx" ON "master_job_rename_outbox" USING btree ("next_attempt_at") WHERE status = 'pending';--> statement-breakpoint
CREATE INDEX "master_job_rename_outbox_master_job_idx" ON "master_job_rename_outbox" USING btree ("master_job_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "co_loading_agent_booking_request" ON "co_loading_agent_booking" USING btree ("company_id","agent_customer_id","request_id") WHERE deleted_at IS NULL;