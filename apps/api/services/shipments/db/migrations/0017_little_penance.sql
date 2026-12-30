CREATE TABLE "master_job_planned_container" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"company_id" uuid NOT NULL,
	"master_job_id" uuid NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"container_number" text DEFAULT '' NOT NULL,
	"type" text DEFAULT '' NOT NULL,
	"shipment_ids" uuid[] DEFAULT '{}' NOT NULL,
	"empty_pickup" date,
	"loading_day" date,
	"gate_in" date,
	"tare_kg" integer,
	"vgm_kg" integer,
	CONSTRAINT "master_job_planned_container_weights_check" CHECK (("master_job_planned_container"."tare_kg" IS NULL OR "master_job_planned_container"."tare_kg" > 0) AND ("master_job_planned_container"."vgm_kg" IS NULL OR "master_job_planned_container"."vgm_kg" > 0))
);
--> statement-breakpoint
ALTER TABLE "master_job_planned_container" ADD CONSTRAINT "master_job_planned_container_master_job_fk" FOREIGN KEY ("master_job_id") REFERENCES "public"."master_job"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "master_job_planned_container_company_id_idx" ON "master_job_planned_container" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "master_job_planned_container_master_job_idx" ON "master_job_planned_container" USING btree ("company_id","master_job_id") WHERE deleted_at IS NULL;