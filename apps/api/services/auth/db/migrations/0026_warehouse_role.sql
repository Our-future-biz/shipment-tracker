-- Owl Council 2, M5: the warehouse role - an account that works in Warehouse Concept only. One more
-- role the check takes; dropped and added again, so it is safe to run twice (every row holds one of
-- the four old roles).
ALTER TABLE "app_user" DROP CONSTRAINT IF EXISTS "app_user_role_check";--> statement-breakpoint
ALTER TABLE "app_user" ADD CONSTRAINT "app_user_role_check" CHECK ("app_user"."role" IN ('superadmin', 'admin', 'manager', 'user', 'warehouse'));
