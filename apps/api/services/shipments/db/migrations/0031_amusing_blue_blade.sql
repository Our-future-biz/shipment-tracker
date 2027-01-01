ALTER TABLE "co_loading_sailing" ADD COLUMN "cutoff_time" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "co_loading_sailing" ADD COLUMN "docs_cutoff_date" date;--> statement-breakpoint
ALTER TABLE "co_loading_sailing" ADD COLUMN "docs_cutoff_time" text DEFAULT '' NOT NULL;