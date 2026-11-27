import { CronJob } from "encore.dev/cron";
import { _cronTruckingRetention } from "../controllers/_cronTruckingRetention.controller";

// Once a day: stop contacts and drivers' names and phones 12 months after the delivery, portal login
// IPs after 6 months (Owl Council 3, D29). Cron jobs don't fire under `encore run`; locally a manager
// uses "Clear now" in Trucking Settings.
export const truckingRetention = new CronJob("trucking-retention", {
  title: "Remove old personal data from Trucking",
  every: "24h",
  endpoint: _cronTruckingRetention,
});
