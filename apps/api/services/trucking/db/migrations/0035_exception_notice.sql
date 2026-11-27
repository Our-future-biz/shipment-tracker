-- An exception recorded in Trucking reaches its job (Owl Council 3, S5): its chat, and a damage or shortage its
-- claims file - the job's cargo claim it is on.
ALTER TABLE "trucking_outbox" DROP CONSTRAINT IF EXISTS "trucking_outbox_kind_check";--> statement-breakpoint
ALTER TABLE "trucking_exception" ADD COLUMN IF NOT EXISTS "job_claim_id" uuid;--> statement-breakpoint
ALTER TABLE "trucking_exception" ADD COLUMN IF NOT EXISTS "job_claim_opened" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "trucking_outbox" ADD CONSTRAINT "trucking_outbox_kind_check" CHECK ("trucking_outbox"."kind" IN ('planned', 'plate', 'delivered', 'billing', 'costs', 'expect_arrival', 'expect_departure', 'cancel_expected', 'real_costs', 'pod', 'delivery_advice', 'stamp', 'claim', 'exception_notice'));
