-- Co-Loading Concept: the day a company's waiting lists count from. A shipment made before it waits
-- for no box (it was handled before Co-Loading was); null counts every shipment not yet departed.
-- Owl Council 2, L3.
-- Safe to run again: the local databases are shared by every branch.
ALTER TABLE "co_loading_setting" ADD COLUMN IF NOT EXISTS "waiting_from" date;
