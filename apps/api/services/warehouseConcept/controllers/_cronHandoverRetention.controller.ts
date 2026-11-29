import { api } from "encore.dev/api";
import { eraseOldHandovers } from "../services/handoverRetention.service";

// Called by the warehouse-handover-retention cron job (cloud deployments) once a day: the driver's name,
// ID characters and signature are taken off hand-overs older than 12 months, and the driver's name and ID
// characters off older WH release lines in History (a voided release too), for every company (Test
// Council S5-Q3 (b)). Takes no input; safe to run again. Cron jobs don't fire under `encore run`: locally
// nothing is erased, as with Trucking's retention.
export const _cronHandoverRetention = api(
  { expose: false, method: "POST", path: "/warehouse-concept/cron/handover-retention" },
  async (): Promise<{ erased: number }> => {
    return { erased: await eraseOldHandovers() };
  },
);
