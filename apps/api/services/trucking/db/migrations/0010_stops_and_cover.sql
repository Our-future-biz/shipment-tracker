ALTER TABLE "trucking_exception" ADD COLUMN "proposal" jsonb;--> statement-breakpoint
ALTER TABLE "trucking_leg" ADD COLUMN "buy_raised_by_user_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "trucking_trip" ADD COLUMN "buy_raised_by_user_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "trucking_haulier_profile" ADD COLUMN "block_kind" text;--> statement-breakpoint
ALTER TABLE "trucking_haulier_profile" ADD COLUMN "blocked_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "trucking_haulier_profile" ADD CONSTRAINT "trucking_haulier_profile_block_kind_check" CHECK ("trucking_haulier_profile"."block_kind" IS NULL OR "trucking_haulier_profile"."block_kind" IN ('QUALITY', 'PAPERS', 'FRAUD'));