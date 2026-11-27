-- Owl Council 3, step 4 part 5 (T8): a copy of each transport order sent - without the pick-up PIN
-- and the haulier's link - kept with its fingerprint; the bytes in the trucking-documents bucket.
-- Orders sent before keep none (they were never kept).
ALTER TABLE "trucking_trip" ADD COLUMN IF NOT EXISTS "order_copies" jsonb DEFAULT '[]'::jsonb NOT NULL;
