import { CronJob } from "encore.dev/cron";
import { _cronTruckingAccrualMonth } from "../controllers/_cronTruckingAccrualMonth.controller";

// Every evening (20:00 UTC, the same day in Prague), so a manager has the whole 3rd working day to close the month
// (Owl Council 4, K9). Cron jobs don't fire under `encore run`.
export const truckingAccrualMonth = new CronJob("trucking-accrual-month", {
  title: "Close last month's haulier accrual in Trucking",
  schedule: "0 20 * * *",
  endpoint: _cronTruckingAccrualMonth,
});
