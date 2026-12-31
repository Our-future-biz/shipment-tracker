import { api } from "encore.dev/api";
import { coLoadingAgentMailService } from "../services/coLoadingAgentMail.service";

// Called by the cron only (expose: false), without a login: e-mails the handling agents their news. Does nothing while the
// server has no e-mail (lib/email). Safe to run twice at once.
export const _cronCoLoadingAgentMail = api(
  { expose: false, auth: false, method: "POST", path: "/internal/shipments/co-loading/agent-mail/run" },
  async (): Promise<{ atOnce: number; daily: number }> => coLoadingAgentMailService.run(),
);
