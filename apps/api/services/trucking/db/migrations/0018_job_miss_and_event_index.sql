CREATE TABLE "trucking_job_miss" (
	"job" text NOT NULL,
	"company_id" uuid NOT NULL,
	"missed_since" timestamp with time zone NOT NULL,
	"last_ok_at" timestamp with time zone,
	"told_at" timestamp with time zone,
	CONSTRAINT "trucking_job_miss_pkey" PRIMARY KEY("job","company_id")
);
--> statement-breakpoint
DROP INDEX "trucking_event_company_id_idx";