-- Owl Council 3, step 3 part 3 (D14, F2·H1·C6).
-- A haulier invoice keeps the VAT id and country its haulier had when it was saved: the VAT register rules
-- (a Czech VAT payer is paid only into a published Czech account) read them. An invoice saved before keeps
-- them empty and is read the strict way, as a Czech VAT payer's, until it is saved again ("Check again").
ALTER TABLE "trucking_haulier_invoice" ADD COLUMN IF NOT EXISTS "haulier_vat_id" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "trucking_haulier_invoice" ADD COLUMN IF NOT EXISTS "haulier_country" text DEFAULT '' NOT NULL;--> statement-breakpoint
-- How the haulier's last added bank account was confirmed, and who confirmed it, as the Customer Database
-- recorded it: shown to the manager who approves a payment in the 30-day hold. "" = not recorded.
ALTER TABLE "trucking_haulier_profile" ADD COLUMN IF NOT EXISTS "bank_accounts_confirmation" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "trucking_haulier_profile" ADD COLUMN IF NOT EXISTS "bank_accounts_confirmed_by" text DEFAULT '' NOT NULL;
