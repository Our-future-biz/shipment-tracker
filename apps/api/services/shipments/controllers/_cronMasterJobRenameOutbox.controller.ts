import { api } from "encore.dev/api";
import { deliverContainerRenames, startContainerRenameTimer } from "../services/masterJobRenames.service";

startContainerRenameTimer();

interface MasterJobRenameOutboxResponse {
  sent: number;
  retry: number;
  failed: number;
}

// Called by the cron only (expose: false), without a login: sends the container numbers corrected on master jobs that
// Invoicing did not get straight after their write.
export const _cronMasterJobRenameOutbox = api(
  { expose: false, auth: false, method: "POST", path: "/internal/shipments/master-job-rename-outbox/deliver" },
  async (): Promise<MasterJobRenameOutboxResponse> => deliverContainerRenames(),
);
