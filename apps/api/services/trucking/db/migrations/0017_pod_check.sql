-- Owl Council 3, step 3 part 1 (R9 · C2, F3 · H3 · C1): our team's check of a POD. A POD the haulier
-- uploads waits for a person to look at it - clean, or with remarks, which open a delivery exception -
-- and Billing and the haulier's payment wait for that check. The haulier says on its upload whether the
-- CMR carries remarks.
ALTER TABLE "trucking_consignment" ADD COLUMN IF NOT EXISTS "pod_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "trucking_consignment" ADD COLUMN IF NOT EXISTS "pod_checked_by" text;--> statement-breakpoint
ALTER TABLE "trucking_consignment" ADD COLUMN IF NOT EXISTS "pod_checked_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "trucking_consignment" ADD COLUMN IF NOT EXISTS "pod_condition" text;--> statement-breakpoint
ALTER TABLE "trucking_consignment" ADD COLUMN IF NOT EXISTS "pod_remarks" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "trucking_document" ADD COLUMN IF NOT EXISTS "haulier_condition" text;--> statement-breakpoint
ALTER TABLE "trucking_document" ADD COLUMN IF NOT EXISTS "haulier_remarks" text DEFAULT '' NOT NULL;--> statement-breakpoint
-- A POD received before the check was asked counts as checked when it was received (its condition is not
-- known): nothing that was ready to bill or to pay waits again.
UPDATE "trucking_consignment" SET "pod_checked_at" = "pod_received_at", "pod_checked_by" = 'Before the POD check'
  WHERE "pod_received_at" IS NOT NULL AND "pod_checked_at" IS NULL;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "trucking_consignment" ADD CONSTRAINT "trucking_consignment_pod_check_check" CHECK (("trucking_consignment"."pod_checked_at" IS NULL OR "trucking_consignment"."pod_received_at" IS NOT NULL) AND ("trucking_consignment"."pod_condition" IS NULL OR "trucking_consignment"."pod_condition" IN ('CLEAN', 'REMARKS')));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "trucking_document" ADD CONSTRAINT "trucking_document_haulier_condition_check" CHECK ("trucking_document"."haulier_condition" IS NULL OR "trucking_document"."haulier_condition" IN ('CLEAN', 'REMARKS'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
