-- Owl Council 2, W3 / S4: a damage / short / over exception is told to the shipment's people through the
-- gate's shipment outbox (retried), as one more kind. Dropped and added again, so it is safe to run twice;
-- every row there holds one of the five old kinds, which the new check takes.
ALTER TABLE "warehouse_shipment_outbox" DROP CONSTRAINT IF EXISTS "wh_outbox_kind_check";--> statement-breakpoint
ALTER TABLE "warehouse_shipment_outbox" ADD CONSTRAINT "wh_outbox_kind_check" CHECK ("warehouse_shipment_outbox"."kind" IN ('received', 'released', 'plate', 'override', 'passBack', 'exception'));
