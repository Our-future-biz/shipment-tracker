ALTER TABLE "public_holiday" ADD COLUMN "created_by_id" uuid;--> statement-breakpoint
ALTER TABLE "public_holiday" ADD COLUMN "created_by_name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "public_holiday" ADD COLUMN "deleted_by_id" uuid;--> statement-breakpoint
ALTER TABLE "public_holiday" ADD COLUMN "deleted_by_name" text DEFAULT '' NOT NULL;