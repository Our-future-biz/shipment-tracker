import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import type { AgentMailTo } from "../interfaces/interfaces";
import { authService } from "../services/auth.service";

/**
 * Internal API of the shipments service: whom of a handling agent of the caller's company an e-mail about its Co-Loading
 * services goes to - its accounts that can sign in and have a password - and our company's name, which signs it.
 */
export const _internalAgentMailTo = api(
  { expose: false, auth: true, method: "GET", path: "/auth/internal/agent-mail-to/:customerId" },
  async ({ customerId }: { customerId: string }): Promise<AgentMailTo> => authService.agentMailTo(getAuthData()!.companyID, customerId),
);
