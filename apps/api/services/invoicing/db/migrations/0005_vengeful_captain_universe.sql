CREATE TABLE "master_job_container_rename" (
	"company_id" uuid NOT NULL,
	"change_id" text NOT NULL,
	"master_job_id" uuid NOT NULL,
	"taken_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "master_job_container_rename_pkey" PRIMARY KEY("company_id","change_id")
);
--> statement-breakpoint
ALTER TABLE "customs_invoice" ADD COLUMN "currency_kept_at_issue" boolean DEFAULT false NOT NULL;