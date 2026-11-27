import { api } from "encore.dev/api";
import log from "encore.dev/log";
import { dailyVatCheck } from "../services/vatRegister.service";

// Called by the trucking-vat-register cron job once a day (cloud deployments): the Czech VAT register read for
// every haulier we owe, in each company (Owl Council 3, D14 (b)). Locally a manager uses "Check the VAT register".
export const _cronTruckingVatCheck = api(
  { expose: false, method: "POST", path: "/trucking/cron/vat-register" },
  async (): Promise<void> => {
    const run = await dailyVatCheck();
    if (run.hauliers) log.info("trucking: VAT register checked", run);
  },
);
