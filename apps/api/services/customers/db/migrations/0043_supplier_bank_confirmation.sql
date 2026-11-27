-- Owl Council 3, step 3 part 3 (F2·H1·C6): how a supplier's last added bank account was confirmed (for
-- example, called back on a number we already had) and who confirmed it. Needed by every save that adds
-- an account from now on; "" for accounts added before it was asked.
ALTER TABLE "customer" ADD COLUMN IF NOT EXISTS "supplier_bank_accounts_confirmation" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "customer" ADD COLUMN IF NOT EXISTS "supplier_bank_accounts_confirmed_by" text DEFAULT '' NOT NULL;
