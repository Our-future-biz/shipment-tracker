CREATE TABLE "trucking_rate_gap_quote" (
	"gap_id" uuid NOT NULL,
	"quote_number" text NOT NULL,
	"company_id" uuid NOT NULL,
	"day" date NOT NULL,
	CONSTRAINT "trucking_rate_gap_quote_pk" PRIMARY KEY("gap_id","quote_number")
);
--> statement-breakpoint
ALTER TABLE "trucking_rate_gap_quote" ADD CONSTRAINT "trucking_rate_gap_quote_gap_fk" FOREIGN KEY ("gap_id") REFERENCES "public"."trucking_rate_gap"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "trucking_rate_gap_quote_company_idx" ON "trucking_rate_gap_quote" USING btree ("company_id","day");