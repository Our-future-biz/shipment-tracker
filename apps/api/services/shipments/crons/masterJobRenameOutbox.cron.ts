import { CronJob } from "encore.dev/cron";
import { _cronMasterJobRenameOutbox } from "../controllers/_cronMasterJobRenameOutbox.controller";

// Sends the container numbers corrected on master jobs that could not go to Invoicing straight away, with retries. Cron
// jobs don't fire under `encore run` - locally the minute timer in masterJobRenames.service does it.
export const masterJobRenameOutbox = new CronJob("shipments-master-job-rename-outbox", {
  title: "Pass corrected container numbers to the cost lines",
  every: "1m",
  endpoint: _cronMasterJobRenameOutbox,
});
