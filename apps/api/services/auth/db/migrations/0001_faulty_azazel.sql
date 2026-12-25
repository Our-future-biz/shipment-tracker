ALTER TABLE "announcement_read" ADD COLUMN "waived" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "announcement" ADD COLUMN "announced_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
-- The notices already there were announced when they were posted, not now.
UPDATE "announcement" SET "announced_at" = "created_at";--> statement-breakpoint
ALTER TABLE "announcement" ADD COLUMN "edited_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "announcement" ADD COLUMN "edited_by_id" uuid;--> statement-breakpoint
ALTER TABLE "announcement" ADD COLUMN "post_key" uuid;--> statement-breakpoint
ALTER TABLE "announcement" ADD CONSTRAINT "announcement_edited_by_id_app_user_id_fk" FOREIGN KEY ("edited_by_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "announcement_edited_by_id_idx" ON "announcement" USING btree ("edited_by_id");--> statement-breakpoint
CREATE UNIQUE INDEX "announcement_post_key_unique" ON "announcement" USING btree ("company_id","author_id","post_key");