import { CronJob } from "encore.dev/cron";
import { _cronTruckingVatCheck } from "../controllers/_cronTruckingVatCheck.controller";

// Once a day: the Czech VAT register read for every haulier with an invoice open or approved and not paid (Owl
// Council 3, D14 (b)). Cron jobs don't fire under `encore run`; locally a manager uses "Check the VAT register".
export const truckingVatCheck = new CronJob("trucking-vat-register", {
  title: "Check hauliers in the Czech VAT register",
  every: "24h",
  endpoint: _cronTruckingVatCheck,
});
