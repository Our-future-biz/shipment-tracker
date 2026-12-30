ALTER TABLE "customs_invoice" ADD COLUMN "currency" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "customs_invoice" ADD COLUMN "fx_date" date;--> statement-breakpoint
ALTER TABLE "customs_invoice" ADD COLUMN "roe_pct" numeric(6, 3);