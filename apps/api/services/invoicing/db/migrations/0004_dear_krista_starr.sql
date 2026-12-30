ALTER TABLE "master_job_cost" ADD COLUMN "supplier_customer_id" uuid;--> statement-breakpoint
ALTER TABLE "master_job_cost" ADD COLUMN "container_number" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "master_job_cost" ADD COLUMN "charge_on" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Container demurrage was always charged on to the customers: its lines go on being so.
UPDATE "master_job_cost" SET "charge_on" = true WHERE "category" = 'container_demurrage';
