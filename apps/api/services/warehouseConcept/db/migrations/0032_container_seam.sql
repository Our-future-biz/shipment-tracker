-- Owl Council 2, step 10: the warehouse container and its Master Job (the seal goes back), the VGM
-- from the houses (dunnage, what was sent), and the customs step before an import box is stripped.
ALTER TABLE "warehouse_container" ADD COLUMN IF NOT EXISTS "master_job_id" uuid;--> statement-breakpoint
ALTER TABLE "warehouse_container" ADD COLUMN IF NOT EXISTS "master_seal_sent" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "warehouse_container" ADD COLUMN IF NOT EXISTS "dunnage_kg" numeric(12, 3);--> statement-breakpoint
ALTER TABLE "warehouse_container" ADD COLUMN IF NOT EXISTS "vgm_sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "warehouse_container" ADD COLUMN IF NOT EXISTS "vgm_sent_by" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "warehouse_container" ADD COLUMN IF NOT EXISTS "vgm_sent_kg" numeric(12, 3);--> statement-breakpoint
ALTER TABLE "warehouse_container" ADD COLUMN IF NOT EXISTS "t1_mrn" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "warehouse_container" ADD COLUMN IF NOT EXISTS "seal_arrived" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "warehouse_container" ADD COLUMN IF NOT EXISTS "customs_unload_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "warehouse_container" ADD COLUMN IF NOT EXISTS "customs_unload_by" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "warehouse_container" ADD COLUMN IF NOT EXISTS "customs_unload_how" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "warehouse_container" ADD COLUMN IF NOT EXISTS "customs_unload_note" text DEFAULT '' NOT NULL;