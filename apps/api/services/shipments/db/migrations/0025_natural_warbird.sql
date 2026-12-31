CREATE TABLE "co_loading_agent_charge" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"company_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	"agent_customer_id" uuid NOT NULL,
	"sailing_id" uuid NOT NULL,
	"shipment_id" uuid,
	"container_no" integer DEFAULT 0 NOT NULL,
	"code" text NOT NULL,
	"what" text NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"currency" text NOT NULL,
	"status" text DEFAULT 'waiting' NOT NULL,
	"asked_by_id" uuid,
	"asked_by_name" text DEFAULT '' NOT NULL,
	"decided_by_id" uuid,
	"decided_by_name" text DEFAULT '' NOT NULL,
	"decided_at" timestamp with time zone,
	"refused_reason" text DEFAULT '' NOT NULL,
	CONSTRAINT "co_loading_agent_charge_status_check" CHECK ("co_loading_agent_charge"."status" IN ('waiting', 'accepted', 'refused', 'withdrawn')),
	CONSTRAINT "co_loading_agent_charge_amount_check" CHECK ("co_loading_agent_charge"."amount" > 0),
	CONSTRAINT "co_loading_agent_charge_for_check" CHECK (("co_loading_agent_charge"."shipment_id" IS NULL) = ("co_loading_agent_charge"."container_no" > 0))
);
--> statement-breakpoint
ALTER TABLE "co_loading_agent_booking" ADD COLUMN "charges_log" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "co_loading_agent_cargo" ADD COLUMN "charges_log" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
CREATE INDEX "co_loading_agent_charge_company_id_idx" ON "co_loading_agent_charge" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "co_loading_agent_charge_service_idx" ON "co_loading_agent_charge" USING btree ("company_id","service_id","status");--> statement-breakpoint
-- What we collect for an agent is owed on to it from now on (invoicing 0007): the bookings accepted before are sent to
-- Invoicing once more, which adds nothing but what is owed on (its agentCharges.service add).
INSERT INTO "shipment_push_outbox" ("company_id", "shipment_id", "target", "changes", "acting_user_id", "acting_role")
SELECT b."company_id", b."shipment_id", 'invoicing', jsonb_build_object('agentCharges', jsonb_build_object('from', '', 'to', b."id"::text)), COALESCE(b."decided_by_id"::text, ''), 'user'
FROM (
	SELECT "id", "company_id", "shipment_id", "decided_by_id", "charges" FROM "co_loading_agent_booking" WHERE "status" = 'accepted'
	UNION ALL
	SELECT "id", "company_id", "shipment_id", "decided_by_id", "charges" FROM "co_loading_agent_cargo" WHERE "status" = 'confirmed'
) b
JOIN "shipment" s ON s."id" = b."shipment_id" AND s."company_id" = b."company_id" AND s."deleted_at" IS NULL
WHERE b."charges" @> '[{"type": "collectable"}]'::jsonb;
