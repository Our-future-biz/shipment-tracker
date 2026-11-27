-- Owl Council 3, step 4 part 2 (M7): who has seen which line of the Trucking bell (a rejection,
-- or an order not confirmed by 14:00 the day before), and the mobile each dispatcher gives the
-- hauliers on the transport order. New tables only; nothing existing changes.
CREATE TABLE IF NOT EXISTS "trucking_bell_seen" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"trip_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trucking_bell_seen_kind_check" CHECK ("trucking_bell_seen"."kind" IN ('REJECTED', 'NOT_CONFIRMED'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "trucking_dispatcher_contact" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"mobile" text DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "trucking_bell_seen_unique" ON "trucking_bell_seen" USING btree ("company_id","user_id","trip_id","kind");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "trucking_dispatcher_contact_unique" ON "trucking_dispatcher_contact" USING btree ("company_id","user_id");