-- Approved haulier invoices and credit notes handed to Pohoda as received documents (Owl Council 3, D13): each export
-- with its file, and on each invoice the last export that carried it.
CREATE TABLE IF NOT EXISTS "trucking_pohoda_export" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"company_id" uuid NOT NULL,
	"from_date" date NOT NULL,
	"to_date" date NOT NULL,
	"documents" integer DEFAULT 0 NOT NULL,
	"invoice_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"file_name" text NOT NULL,
	"file_sha256" text NOT NULL,
	"file_base64" text NOT NULL,
	"created_by_user_id" uuid,
	"created_by" text DEFAULT '' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "trucking_haulier_invoice" ADD COLUMN IF NOT EXISTS "pohoda_export_id" uuid;--> statement-breakpoint
ALTER TABLE "trucking_haulier_invoice" ADD COLUMN IF NOT EXISTS "pohoda_exported_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trucking_pohoda_export_company_id_idx" ON "trucking_pohoda_export" USING btree ("company_id","created_at");
