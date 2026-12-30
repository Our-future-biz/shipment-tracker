CREATE TABLE "master_job_filing" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"company_id" uuid NOT NULL,
	"master_job_id" uuid NOT NULL,
	"filing" text NOT NULL,
	"due_date" date,
	"due_time" text DEFAULT '' NOT NULL,
	"vessel" text DEFAULT '' NOT NULL,
	"voyage" text DEFAULT '' NOT NULL,
	"shipment_ids" uuid[] DEFAULT '{}' NOT NULL,
	"ticked_ids" uuid[] DEFAULT '{}' NOT NULL,
	"sent_by_id" uuid NOT NULL,
	"sent_by_name" text DEFAULT '' NOT NULL,
	CONSTRAINT "master_job_filing_filing_check" CHECK ("master_job_filing"."filing" IN ('vgmClosing', 'siClosing', 'amsDeadline', 'isfDeadline'))
);
--> statement-breakpoint
ALTER TABLE "master_job_filing" ADD CONSTRAINT "master_job_filing_master_job_fk" FOREIGN KEY ("master_job_id") REFERENCES "public"."master_job"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "master_job_filing_company_id_idx" ON "master_job_filing" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "master_job_filing_live_unique" ON "master_job_filing" USING btree ("company_id","master_job_id","filing") WHERE deleted_at IS NULL;