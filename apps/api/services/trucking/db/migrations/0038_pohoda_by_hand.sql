-- "Entered in Pohoda by hand" (Review 3 R3A-3; Test Council S11-03, S11-04): a document the export leaves out (its
-- figures do not add up, no ČNB rate) is booked in Pohoda by hand and could never get the export mark, so it stayed in
-- every month-end accrual and every later export pulled it in again. A manager marks it: who and why are kept on the
-- invoice (pohoda_exported_at is the day of the mark). And each export keeps the documents it could not put in its
-- file, with why. Safe to run twice.
ALTER TABLE "trucking_haulier_invoice" ADD COLUMN IF NOT EXISTS "pohoda_by_hand_by" text;--> statement-breakpoint
ALTER TABLE "trucking_haulier_invoice" ADD COLUMN IF NOT EXISTS "pohoda_by_hand_reason" text;--> statement-breakpoint
ALTER TABLE "trucking_pohoda_export" ADD COLUMN IF NOT EXISTS "skipped" jsonb DEFAULT '[]'::jsonb NOT NULL;
