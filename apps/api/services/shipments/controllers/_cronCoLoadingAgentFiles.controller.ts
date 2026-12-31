import { api } from "encore.dev/api";
import { coLoadingAgentFileService } from "../services/coLoadingAgentFile.service";

// Called by the cron only (expose: false), without a login: removes from storage the agents' files no record keeps. Safe to run twice at once.
export const _cronCoLoadingAgentFiles = api(
  { expose: false, auth: false, method: "POST", path: "/internal/shipments/co-loading/agent-files/sweep" },
  async (): Promise<{ removed: number }> => coLoadingAgentFileService.sweep(),
);
