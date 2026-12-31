CREATE TABLE "co_loading_agent_mail" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"off" boolean DEFAULT false NOT NULL,
	"digest_day" date,
	"digest_until" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "co_loading_agent_act" ADD COLUMN "mail" text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE INDEX "co_loading_agent_act_mail_idx" ON "co_loading_agent_act" USING btree ("at") WHERE "co_loading_agent_act"."mail" IN ('now', 'daily');--> statement-breakpoint
ALTER TABLE "co_loading_agent_act" ADD CONSTRAINT "co_loading_agent_act_mail_check" CHECK ("co_loading_agent_act"."mail" IN ('', 'now', 'sent', 'daily'));