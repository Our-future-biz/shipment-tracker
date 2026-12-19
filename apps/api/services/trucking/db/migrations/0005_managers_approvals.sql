CREATE TABLE "trucking_approval_note" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"queue" text NOT NULL,
	"subject_id" uuid NOT NULL,
	"text" text NOT NULL,
	"by_user_id" uuid,
	"by_name" text DEFAULT '' NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trucking_approval_note_queue_check" CHECK ("trucking_approval_note"."queue" IN ('margin', 'cover'))
);
--> statement-breakpoint
ALTER TABLE "trucking_bell_seen" DROP CONSTRAINT "trucking_bell_seen_kind_check";--> statement-breakpoint
CREATE UNIQUE INDEX "trucking_approval_note_unique" ON "trucking_approval_note" USING btree ("company_id","queue","subject_id");--> statement-breakpoint
CREATE INDEX "trucking_event_answer_idx" ON "trucking_event" USING btree ("company_id","at" DESC NULLS LAST) WHERE payload -> 'answer' IS NOT NULL;--> statement-breakpoint
ALTER TABLE "trucking_bell_seen" ADD CONSTRAINT "trucking_bell_seen_kind_check" CHECK ("trucking_bell_seen"."kind" IN ('REJECTED', 'NOT_CONFIRMED', 'SELL_LIST_ENDING', 'ANSWERED'));