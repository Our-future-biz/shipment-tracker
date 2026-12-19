CREATE TABLE "trucking_accrual_month" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"month" text NOT NULL,
	"month_end" date NOT NULL,
	"rows" jsonb NOT NULL,
	"totals" jsonb NOT NULL,
	"unpriced" jsonb NOT NULL,
	"closed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_by" text DEFAULT '' NOT NULL,
	"closed_by_user_id" uuid,
	CONSTRAINT "trucking_accrual_month_month_check" CHECK ("trucking_accrual_month"."month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
CREATE INDEX "trucking_accrual_month_company_id_idx" ON "trucking_accrual_month" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "trucking_accrual_month_unique" ON "trucking_accrual_month" USING btree ("company_id","month");--> statement-breakpoint
-- A closed month never changes (Owl Council 4, F8): the function is the baseline's, of the closed internal months.
CREATE TRIGGER trucking_accrual_month_immutable BEFORE DELETE OR UPDATE ON "trucking_accrual_month" FOR EACH ROW EXECUTE FUNCTION trucking_internal_closed_immutable();
