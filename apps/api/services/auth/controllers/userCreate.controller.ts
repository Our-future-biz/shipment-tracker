import { api } from "encore.dev/api";
import { requireRole } from "../../../lib/rbac";
import { authService } from "../services/auth.service";
import type { PasswordLinkMade } from "../interfaces/interfaces";
import type { AuthUserInfo } from "../services/auth.service";

interface UserCreateRequest {
  email: string;
  /** Needed, but for role "agent", which sets its own through the link in the answer: none is taken there. */
  password?: string;
  displayName?: string;
  role?: string; // admin | manager | user | warehouse | agent
  departmentId?: string | null;
  branchId?: string | null;
  /** Role "agent" only, and needed there: the agent's company in the Customer Database. */
  agentCustomerId?: string | null;
}

interface UserCreateResponse {
  user: AuthUserInfo;
  /** Role "agent" only: the link through which the agent sets its password. Shown once. */
  passwordLink: PasswordLinkMade | null;
}

// Admins and managers add users to their OWN company; companyId comes from the token.
export const userCreate = api(
  { expose: true, auth: true, method: "POST", path: "/auth/users", sensitive: true },
  async (req: UserCreateRequest): Promise<UserCreateResponse> => {
    const actor = requireRole("admin", "manager");
    return authService.createUser(actor.companyID, actor, req);
  },
);
