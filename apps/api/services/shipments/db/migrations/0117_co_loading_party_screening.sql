-- Test Council S2-Q3 (the owner's answer (b) for the pilot): a sanctions screening the desk records on a
-- Co-Loading sailing's Screening card for a party typed by hand on a shipment (no Customer Database
-- company to screen it on), kept with the shipment: who, when, against which lists, the result and a note.
-- A screening is of the name: the newest of a name on any of the company's shipments counts wherever the
-- name is typed (Review money M2), read by the name index below.
-- Safe to run again: the local databases are shared by every branch.
CREATE TABLE IF NOT EXISTS "co_loading_party_screening" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"company_id" uuid NOT NULL,
	"shipment_id" uuid NOT NULL,
	"sailing_id" uuid,
	"party_name" text NOT NULL,
	"name_key" text NOT NULL,
	"result" text NOT NULL,
	"lists" text DEFAULT '' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"screened_by" text DEFAULT '' NOT NULL,
	"screened_by_user_id" uuid,
	CONSTRAINT "co_loading_party_screening_result_check" CHECK ("co_loading_party_screening"."result" IN ('clear', 'possible_match', 'match'))
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "co_loading_party_screening" ADD CONSTRAINT "co_loading_party_screening_shipment_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."shipment"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "co_loading_party_screening_company_id_idx" ON "co_loading_party_screening" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "co_loading_party_screening_shipment_idx" ON "co_loading_party_screening" USING btree ("company_id","shipment_id","name_key","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "co_loading_party_screening_name_idx" ON "co_loading_party_screening" USING btree ("company_id","name_key","created_at");
