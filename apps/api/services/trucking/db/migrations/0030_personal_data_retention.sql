-- How long Trucking keeps personal data (Owl Council 3, C9 · D29): when a booking's stop contacts and
-- a trip's driver were removed, and the retention job's last run per company.
ALTER TABLE "trucking_consignment" ADD COLUMN IF NOT EXISTS "personal_data_cleared_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "trucking_trip" ADD COLUMN IF NOT EXISTS "personal_data_cleared_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "trucking_settings" ADD COLUMN IF NOT EXISTS "retention_run" jsonb;--> statement-breakpoint
-- The history stays append-only, with one exception: the retention job may take personal data out of
-- an entry's payload once its period is over. It says so in its own transaction
-- (set_config('trucking.retention', 'on', true)), and only the payload may change; anything else -
-- a delete, another column, an update without the setting - is refused as before.
CREATE OR REPLACE FUNCTION trucking_event_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE'
    AND coalesce(current_setting('trucking.retention', true), '') = 'on'
    AND NEW.id = OLD.id
    AND NEW.company_id = OLD.company_id
    AND NEW.kind = OLD.kind
    AND NEW.customer_id IS NOT DISTINCT FROM OLD.customer_id
    AND NEW.consignment_id IS NOT DISTINCT FROM OLD.consignment_id
    AND NEW.trip_id IS NOT DISTINCT FROM OLD.trip_id
    AND NEW.by_user_id IS NOT DISTINCT FROM OLD.by_user_id
    AND NEW.by_name = OLD.by_name
    AND NEW.at = OLD.at
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Trucking events cannot be changed or deleted';
END;
$$ LANGUAGE plpgsql;
