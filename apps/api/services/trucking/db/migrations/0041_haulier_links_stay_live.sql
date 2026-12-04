-- A re-sent transport order adds a link and keeps the ones already out live (Owl Council 3, T9: the driver holds one);
-- the schema dropped the one-live-link-per-trip unique index then, but no migration removed it, so "Record as sent
-- again" without "stop the earlier link" failed with a duplicate key (group recheck TC-0771). The plain
-- trucking_haulier_link_trip_idx keeps the lookups by trip. Safe to run twice.
DROP INDEX IF EXISTS "trucking_haulier_link_one_live";
