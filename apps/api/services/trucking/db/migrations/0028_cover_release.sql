-- Owl Council 3, step 5 part 2 (C4 · M5 · H9, D25): a manager's release of a truck whose goods are
-- worth more than its haulier's approved cargo cover (the goods value itself is kept on the load).
ALTER TABLE "trucking_trip" ADD COLUMN IF NOT EXISTS "cover_release" jsonb;
