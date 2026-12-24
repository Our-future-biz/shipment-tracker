CREATE TABLE "tariff_change" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"company_id" uuid NOT NULL,
	"tariff_id" uuid NOT NULL,
	"version_id" uuid,
	"changed_by_user_id" uuid,
	"changed_by" text DEFAULT '' NOT NULL,
	"what" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ocean_rate" ADD COLUMN "currencies" jsonb;--> statement-breakpoint
ALTER TABLE "tariff_change" ADD CONSTRAINT "tariff_change_tariff_fk" FOREIGN KEY ("tariff_id") REFERENCES "public"."tariff"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tariff_change_company_id_idx" ON "tariff_change" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "tariff_change_tariff_idx" ON "tariff_change" USING btree ("tariff_id","created_at");