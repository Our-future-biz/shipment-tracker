-- Review 2 money M2 (the owner's answer "Yes, add the tick"): a manager's "All invoices are in" of one box cost of a
-- Co-Loading sailing - its Origin Costs, Ocean Freight or Destination Costs. While it holds, nothing more of that cost is
-- accrued on the month-end list, and the difference from its estimate is shown as a difference only. It holds only while
-- the cost's invoices come to exactly what they came to when it was ticked (`invoiced`, per currency). One live tick per
-- sailing and cost; "Undo" soft-deletes it. Each tick and Undo is also kept in the sailing's record of changes.
-- Safe to run again: the local databases are shared by every branch.
CREATE TABLE IF NOT EXISTS "co_loading_invoices_in" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"company_id" uuid NOT NULL,
	"sailing_id" uuid NOT NULL,
	"cost_kind" text NOT NULL,
	"invoiced" jsonb NOT NULL,
	"confirmed_by_id" uuid,
	"confirmed_by_name" text DEFAULT '' NOT NULL,
	"confirmed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "co_loading_invoices_in_cost_kind_check" CHECK ("co_loading_invoices_in"."cost_kind" IN ('origin', 'ocean', 'destination'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "co_loading_invoices_in_company_id_idx" ON "co_loading_invoices_in" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "co_loading_invoices_in_one_live" ON "co_loading_invoices_in" USING btree ("company_id","sailing_id","cost_kind") WHERE deleted_at IS NULL;
