import { CronJob } from "encore.dev/cron";
import { _cronHandoverRetention } from "../controllers/_cronHandoverRetention.controller";

// Once a day: the driver's name, ID characters and signature leave a WH release's hand-over 12 months
// after the release, unless an exception is still open on the record (Test Council S5-Q3 (b)); the
// plate and the day stay. Cron jobs don't fire under `encore run`.
export const warehouseHandoverRetention = new CronJob("warehouse-handover-retention", {
  title: "Remove drivers' details from old warehouse hand-overs",
  every: "24h",
  endpoint: _cronHandoverRetention,
});
