CREATE TABLE "master_job_change" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"master_job_id" uuid NOT NULL,
	"user_id" uuid,
	"field" text NOT NULL,
	"subject" text DEFAULT '' NOT NULL,
	"old_value" text,
	"new_value" text,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "master_job" ADD COLUMN "note" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "master_job" ADD COLUMN "note_by_name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "master_job" ADD COLUMN "note_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "master_job_change_master_job_idx" ON "master_job_change" USING btree ("company_id","master_job_id","changed_at");