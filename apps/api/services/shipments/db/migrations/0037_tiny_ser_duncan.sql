CREATE TABLE "master_job_cover_read" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"company_id" uuid NOT NULL,
	"master_job_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "master_job_cover_read_user_master_job_uq" UNIQUE("user_id","master_job_id")
);
--> statement-breakpoint
ALTER TABLE "master_job_cover_read" ADD CONSTRAINT "master_job_cover_read_master_job_id_master_job_id_fk" FOREIGN KEY ("master_job_id") REFERENCES "public"."master_job"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "master_job_cover_read_company_id_idx" ON "master_job_cover_read" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "master_job_cover_read_master_job_idx" ON "master_job_cover_read" USING btree ("master_job_id");