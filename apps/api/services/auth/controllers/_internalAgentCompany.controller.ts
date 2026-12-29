import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { authService } from "../services/auth.service";

// Internal only: the company of the Customer Database the signed-in handling agent works for, read from its own
// account now - never from what the request says; null for everybody else.
export const _internalAgentCompany = api(
  { expose: false, auth: true, method: "GET", path: "/auth/internal/agent-company" },
  async (): Promise<{ agentCustomerId: string | null }> => {
    const { userID, companyID } = getAuthData()!;
    return { agentCustomerId: await authService.agentCompanyOf(companyID, userID) };
  },
);
