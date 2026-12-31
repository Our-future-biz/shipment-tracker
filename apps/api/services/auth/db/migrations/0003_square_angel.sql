CREATE TABLE "agent_password_link" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	CONSTRAINT "agent_password_link_hash_check" CHECK ("agent_password_link"."token_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "agent_sign_in_code" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"token_hash" text NOT NULL,
	"code_hash" text NOT NULL,
	"token_version" integer NOT NULL,
	"tries" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app_user" ADD COLUMN "password_own_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app_user" ADD COLUMN "last_signed_in_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "agent_password_link" ADD CONSTRAINT "agent_password_link_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_sign_in_code" ADD CONSTRAINT "agent_sign_in_code_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_password_link_company_id_idx" ON "agent_password_link" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "agent_password_link_hash_unique" ON "agent_password_link" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "agent_password_link_user_idx" ON "agent_password_link" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "agent_sign_in_code_hash_unique" ON "agent_sign_in_code" USING btree ("token_hash");