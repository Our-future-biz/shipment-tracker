-- Owl Council 3, step 3 part 2 (D12, F7): a haulier invoice keeps the day we received it and the due
-- date printed on it; our due date (due_date) counts the haulier's agreed payment days from the day we
-- received it. Invoices entered before keep their due date as typed, which was the printed one.
ALTER TABLE "trucking_haulier_invoice" ADD COLUMN IF NOT EXISTS "received_on" date;--> statement-breakpoint
ALTER TABLE "trucking_haulier_invoice" ADD COLUMN IF NOT EXISTS "stated_due_date" date;--> statement-breakpoint
UPDATE "trucking_haulier_invoice" SET "stated_due_date" = "due_date" WHERE "stated_due_date" IS NULL AND "due_date" IS NOT NULL;
