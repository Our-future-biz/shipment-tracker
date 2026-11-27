import { api } from "encore.dev/api";
import log from "encore.dev/log";
import { clearPersonalData } from "../services/retention.service";

// Called by the trucking-retention cron job (cloud deployments) once a day: takes out personal data
// past its period for every company (Owl Council 3, D29). Locally a manager uses "Clear now".
export const _cronTruckingRetention = api(
  { expose: false, method: "POST", path: "/trucking/cron/retention" },
  async (): Promise<void> => {
    const runs = await clearPersonalData();
    const total = [...runs.values()].reduce((n, r) => n + r.consignments + r.trips + r.events + r.sessions, 0);
    if (total) log.info("trucking retention: personal data removed", { companies: runs.size, total });
  },
);
