import { CronJob } from "encore.dev/cron";
import { _cronCoLoadingAgentMail } from "../controllers/_cronCoLoadingAgentMail.controller";

// The e-mails to handling agents (Council Outlay 18, T4): a refusal or an approved box within a minute, the rest once a
// working day from 7:00 Prague time - which a schedule in UTC cannot say, so each run asks the clock (lib/coLoadingAgentMail).
export const coLoadingAgentMail = new CronJob("shipments-co-loading-agent-mail", {
  title: "E-mail the handling agents their news",
  every: "1m",
  endpoint: _cronCoLoadingAgentMail,
});
