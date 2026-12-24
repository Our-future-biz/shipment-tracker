CREATE TABLE "invoice_profile_change" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"company_id" uuid NOT NULL,
	"changed_by_id" uuid NOT NULL,
	"changed_by_name" text DEFAULT '' NOT NULL,
	"changes" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bank_statement_entry" ADD COLUMN "reversal" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "bank_statement" ADD COLUMN "removed_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "bank_statement" ADD COLUMN "removed_by" text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE INDEX "invoice_profile_change_company_id_idx" ON "invoice_profile_change" USING btree ("company_id","created_at");