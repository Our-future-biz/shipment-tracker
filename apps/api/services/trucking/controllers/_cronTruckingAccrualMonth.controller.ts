import { api } from "encore.dev/api";
import log from "encore.dev/log";
import { accrualMonthService } from "../services/accrualMonth.service";
import { runWatched } from "../services/jobWatch.service";

/** Closes last month's haulier accrual from its 3rd working day, where no manager has (Owl Council 4, K9). */
export const _cronTruckingAccrualMonth = api({ expose: false, method: "POST", path: "/trucking/cron/accrual-month" }, async (): Promise<void> => {
  await runWatched("accrual", async () => {
    const missed: string[] = [];
    const closed = await accrualMonthService.closeDue(new Date(), missed);
    if (closed) log.info("trucking: haulier accruals closed", { companies: closed });
    if (missed.length) throw new Error(`not closed for ${missed.length} of the companies`);
  });
});
