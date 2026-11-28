-- Review 3, M1 (Test Council S11-02): a line copied from a quote keeps whether the quote priced it from a
-- trucking tariff. true: the road leg's estimate, which Trucking's own lines replace. false: known not to be (typed
-- by hand on the quote, or any row entered or written since) - never taken for the leg's estimate, whatever its
-- charge code. The column has no default: the rows that exist read NULL = not known, and only for those the
-- code-based stop-gap applies (utils/truckingLines replacedWithoutMark); the app writes true or false on every row
-- it makes from now on. The line a push took away keeps the Trucking set that took it, so the job's history can be
-- told of it, once, also when the push is sent twice.
ALTER TABLE "invoice_cost" ADD COLUMN IF NOT EXISTS "source_quote_trucking" boolean;--> statement-breakpoint
ALTER TABLE "invoice_cost" ADD COLUMN IF NOT EXISTS "replaced_by_trucking_ref" text;--> statement-breakpoint
ALTER TABLE "invoice_selling_cost" ADD COLUMN IF NOT EXISTS "source_quote_trucking" boolean;--> statement-breakpoint
ALTER TABLE "invoice_selling_cost" ADD COLUMN IF NOT EXISTS "replaced_by_trucking_ref" text;
