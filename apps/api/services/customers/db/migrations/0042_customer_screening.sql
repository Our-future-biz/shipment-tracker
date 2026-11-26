-- Owl Council 2, C9: the sanctions screening of a company - its last screening on the customer (who, when,
-- which lists, what result), and every screening kept in customer_screening. Safe to run again.
CREATE TABLE IF NOT EXISTS "customer_screening" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"company_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"result" text NOT NULL,
	"lists" text DEFAULT '' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"screened_by" text DEFAULT '' NOT NULL,
	"screened_by_user_id" uuid,
	CONSTRAINT "customer_screening_result_check" CHECK ("customer_screening"."result" IN ('clear', 'possible_match', 'match'))
);
--> statement-breakpoint
ALTER TABLE "customer" ADD COLUMN IF NOT EXISTS "screening_result" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "customer" ADD COLUMN IF NOT EXISTS "screening_lists" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "customer" ADD COLUMN IF NOT EXISTS "screening_note" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "customer" ADD COLUMN IF NOT EXISTS "screened_by" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "customer" ADD COLUMN IF NOT EXISTS "screened_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "customer" ADD COLUMN IF NOT EXISTS "screened_at" timestamp with time zone;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "customer_screening" ADD CONSTRAINT "customer_screening_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "customer_screening_company_id_idx" ON "customer_screening" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "customer_screening_customer_id_idx" ON "customer_screening" USING btree ("customer_id","created_at");--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "customer" ADD CONSTRAINT "customer_screening_result_check" CHECK ("customer"."screening_result" IN ('', 'clear', 'possible_match', 'match'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
