import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { authService } from "../services/auth.service";

/**
 * Internal API of the customers service: how many accounts of the caller's company work for this
 * handling agent and can sign in, asked before the agent's company is deleted - its people would go
 * on signing in and booking for a company that is no more.
 */
export const _internalAgentAccountCount = api(
  { expose: false, auth: true, method: "GET", path: "/auth/internal/agent-account-count/:customerId" },
  async ({ customerId }: { customerId: string }): Promise<{ count: number }> => ({ count: await authService.agentAccountsOf(getAuthData()!.companyID, customerId) }),
);
