-- Of a claim raised in Trucking (Test Council S7-02): the manager who last changed its status or amount in the job's
-- claims file, or deleted it. Given up there, the haulier's full price is due, and Trucking refuses that manager the
-- approval of the payment - one manager both gave a claim up and approved the full payment alone. Claims changed before
-- this keep none. Safe to run twice.
ALTER TABLE "shipment_claim" ADD COLUMN IF NOT EXISTS "decision_by_user_id" uuid;
