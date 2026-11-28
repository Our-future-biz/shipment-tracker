-- Test Council S5-03: the seal on the papers as it stood when the customs step before stripping was recorded.
-- The "Seal differs" mark was worked out again on every read from the container's editable seal, so retyping
-- that seal turned a red mark green. The mark is now judged by this copy. Empty for a container whose step was
-- recorded before this column existed (the container's own seal counts then). Safe to run again.
ALTER TABLE "warehouse_container" ADD COLUMN IF NOT EXISTS "seal_papers_at_unload" text DEFAULT '' NOT NULL;
