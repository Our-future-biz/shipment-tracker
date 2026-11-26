-- Owl Council 2, step 9: the variance tolerance (how far a re-weigh or a remeasurement may be off
-- the declared weight / volume) is a company setting; it was a fixed 5 % in the code.
ALTER TABLE "warehouse_settings" ADD COLUMN IF NOT EXISTS "tolerance_pct" numeric(5, 2) DEFAULT 5 NOT NULL;
