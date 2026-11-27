-- The Trucking bell also warns of a customer's contract list about to end (Owl Council 3, S8).
ALTER TABLE "trucking_bell_seen" DROP CONSTRAINT IF EXISTS "trucking_bell_seen_kind_check";--> statement-breakpoint
ALTER TABLE "trucking_bell_seen" ADD CONSTRAINT "trucking_bell_seen_kind_check" CHECK ("trucking_bell_seen"."kind" IN ('REJECTED', 'NOT_CONFIRMED', 'SELL_LIST_ENDING'));
