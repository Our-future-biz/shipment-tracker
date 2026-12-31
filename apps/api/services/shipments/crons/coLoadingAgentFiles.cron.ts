import { CronJob } from "encore.dev/cron";
import { _cronCoLoadingAgentFiles } from "../controllers/_cronCoLoadingAgentFiles.controller";

// Clears storage of handling agents' files that no record keeps: a send or a withdrawal that broke off in between. Every file we
// have a record of stays, the refused ones too.
export const coLoadingAgentFiles = new CronJob("shipments-co-loading-agent-files", {
  title: "Clear storage of agents' files no record keeps",
  schedule: "20 2 * * *",
  endpoint: _cronCoLoadingAgentFiles,
});
