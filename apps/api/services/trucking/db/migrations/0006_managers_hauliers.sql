CREATE TABLE "trucking_rate_gap_day" (
	"gap_id" uuid NOT NULL,
	"day" date NOT NULL,
	"company_id" uuid NOT NULL,
	"count" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "trucking_rate_gap_day_pk" PRIMARY KEY("gap_id","day"),
	CONSTRAINT "trucking_rate_gap_day_count_check" CHECK ("trucking_rate_gap_day"."count" >= 1)
);
--> statement-breakpoint
CREATE TABLE "trucking_vat_run" (
	"company_id" uuid PRIMARY KEY NOT NULL,
	"last_run_at" timestamp with time zone NOT NULL,
	"failed" boolean NOT NULL
);
--> statement-breakpoint
ALTER TABLE "trucking_rate_gap_day" ADD CONSTRAINT "trucking_rate_gap_day_gap_fk" FOREIGN KEY ("gap_id") REFERENCES "public"."trucking_rate_gap"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "trucking_rate_gap_day_company_idx" ON "trucking_rate_gap_day" USING btree ("company_id","day");--> statement-breakpoint
CREATE INDEX "trucking_event_after_order_idx" ON "trucking_event" USING btree ("company_id","at" DESC NULLS LAST) WHERE payload -> 'facts' ->> 'afterOrder' = 'true';