ALTER TABLE "co_loading_agent_charge" ADD COLUMN "request_id" uuid;--> statement-breakpoint
ALTER TABLE "co_loading_box_proposal" ADD COLUMN "request_id" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX "co_loading_agent_charge_request" ON "co_loading_agent_charge" USING btree ("company_id","agent_customer_id","request_id") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "co_loading_box_proposal_request" ON "co_loading_box_proposal" USING btree ("company_id","agent_customer_id","request_id") WHERE deleted_at IS NULL;