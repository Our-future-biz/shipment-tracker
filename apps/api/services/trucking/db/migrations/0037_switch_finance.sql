-- Who of a company's pilot people does the finance work (Test Council X-Q2 (a)): entering haulier invoices, approving
-- above 50,000 CZK, Mark paid and the Pohoda export are Trucking pages, open to pilot people only - so finance is named
-- with the desk on the company switch, and "Ready for the go" says when nobody is. Safe to run twice.
ALTER TABLE "trucking_switch" ADD COLUMN IF NOT EXISTS "finance_user_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;
