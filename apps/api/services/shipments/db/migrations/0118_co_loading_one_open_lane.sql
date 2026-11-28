-- Test Council S1-13: one open Co-Loading service per Service Name and kind of freight (Owl Council 2, M2), held by the
-- database too, so two people opening the same lane at the same second cannot both get in. Sea LCL and Sea FCL are one
-- kind of freight. Made only when no two open services share a lane already, so the deploy never fails on old data.
-- Where two do (the board flags them), the index is left out with a notice: close one of them, then create the index by
-- hand with the CREATE statement below. Deploy check:
--   SELECT company_id, lower(trim(service_name)), CASE WHEN mode IN ('sea_lcl','sea_fcl') THEN 'sea' ELSE mode END, count(*)
--   FROM co_loading_service WHERE closed_at IS NULL AND deleted_at IS NULL GROUP BY 1, 2, 3 HAVING count(*) > 1;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "co_loading_service"
    WHERE closed_at IS NULL AND deleted_at IS NULL
    GROUP BY "company_id", lower(trim("service_name")), (CASE WHEN "mode" IN ('sea_lcl', 'sea_fcl') THEN 'sea' ELSE "mode" END)
    HAVING count(*) > 1
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS "co_loading_service_one_open_lane" ON "co_loading_service" USING btree ("company_id",lower(trim("service_name")),(CASE WHEN "mode" IN ('sea_lcl', 'sea_fcl') THEN 'sea' ELSE "mode" END)) WHERE closed_at IS NULL AND deleted_at IS NULL;
  ELSE
    RAISE NOTICE 'co_loading_service_one_open_lane not made: two open services share a lane; close one, then create the index';
  END IF;
END $$;
