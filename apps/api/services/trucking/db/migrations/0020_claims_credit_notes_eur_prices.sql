-- Owl Council 3, step 3 part 4 (D15; F4 · H4; F7).
-- A claim against a haulier decided from now on goes to its job's claims file in Shipments (outbox kind
-- "claim"), whose status decides the haulier's invoice. One decided before keeps being taken off as it was.
ALTER TABLE "trucking_exception" ADD COLUMN IF NOT EXISTS "claim_filed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "trucking_outbox" DROP CONSTRAINT IF EXISTS "trucking_outbox_kind_check";--> statement-breakpoint
ALTER TABLE "trucking_outbox" ADD CONSTRAINT "trucking_outbox_kind_check" CHECK ("trucking_outbox"."kind" IN ('planned', 'plate', 'delivered', 'billing', 'costs', 'expect_arrival', 'expect_departure', 'cancel_expected', 'real_costs', 'pod', 'delivery_advice', 'stamp', 'claim'));--> statement-breakpoint
-- The haulier's credit note to an approved invoice: a document of its own, naming that invoice, whose lines
-- give back on its trips (never the trip's one live invoice line, so the unique index leaves them out).
ALTER TABLE "trucking_haulier_invoice" ADD COLUMN IF NOT EXISTS "kind" text DEFAULT 'INVOICE' NOT NULL;--> statement-breakpoint
ALTER TABLE "trucking_haulier_invoice" ADD COLUMN IF NOT EXISTS "credits_invoice_id" uuid;--> statement-breakpoint
ALTER TABLE "trucking_haulier_invoice" ADD COLUMN IF NOT EXISTS "credits_invoice_number" text DEFAULT '' NOT NULL;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "trucking_haulier_invoice" ADD CONSTRAINT "trucking_haulier_invoice_credits_fk" FOREIGN KEY ("credits_invoice_id") REFERENCES "public"."trucking_haulier_invoice"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "trucking_haulier_invoice" ADD CONSTRAINT "trucking_haulier_invoice_kind_check" CHECK ("trucking_haulier_invoice"."kind" IN ('INVOICE', 'CREDIT_NOTE') AND ("trucking_haulier_invoice"."kind" = 'CREDIT_NOTE') = ("trucking_haulier_invoice"."credits_invoice_id" IS NOT NULL));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trucking_haulier_invoice_credits_idx" ON "trucking_haulier_invoice" USING btree ("company_id","credits_invoice_id") WHERE credits_invoice_id IS NOT NULL;--> statement-breakpoint
ALTER TABLE "trucking_haulier_invoice_line" ADD COLUMN IF NOT EXISTS "credit" boolean DEFAULT false NOT NULL;--> statement-breakpoint
DROP INDEX IF EXISTS "trucking_haulier_invoice_line_target_unique";--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "trucking_haulier_invoice_line_target_unique" ON "trucking_haulier_invoice_line" USING btree ("company_id","target_kind","target_id") WHERE deleted_at IS NULL AND live AND NOT credit;--> statement-breakpoint
-- A CZK line against a trip priced in EUR: the EUR expected and the ČNB rate of the DUZP it was turned into CZK at.
ALTER TABLE "trucking_haulier_invoice_line" ADD COLUMN IF NOT EXISTS "price_currency" text;--> statement-breakpoint
ALTER TABLE "trucking_haulier_invoice_line" ADD COLUMN IF NOT EXISTS "price_expected" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "trucking_haulier_invoice_line" ADD COLUMN IF NOT EXISTS "rate" numeric(12, 6);
