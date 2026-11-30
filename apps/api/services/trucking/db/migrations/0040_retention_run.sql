-- The retention job's last run per company (Owl Council 3, D29), apart from trucking_settings: "Clear now" in a
-- company that never saved its settings removed the data and kept saying "Not run yet.", and a run must not count as a
-- settings save (updated_at / version = "Settings confirmed"). Runs recorded before stay in trucking_settings.retention_run
-- and are read from there until the next one. Safe to run twice.
CREATE TABLE IF NOT EXISTS "trucking_retention_run" (
	"company_id" uuid PRIMARY KEY NOT NULL,
	"last_run_at" timestamp with time zone NOT NULL,
	"run" jsonb NOT NULL
);
