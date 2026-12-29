ALTER TABLE "app_user" DROP CONSTRAINT "app_user_role_check";--> statement-breakpoint
ALTER TABLE "app_user" ADD COLUMN "agent_customer_id" uuid;--> statement-breakpoint
ALTER TABLE "app_user" ADD CONSTRAINT "app_user_agent_company_check" CHECK (("app_user"."role" = 'agent') = ("app_user"."agent_customer_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "app_user" ADD CONSTRAINT "app_user_role_check" CHECK ("app_user"."role" IN ('superadmin', 'admin', 'manager', 'user', 'warehouse', 'agent'));