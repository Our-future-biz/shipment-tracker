import { api } from "encore.dev/api";
import { requireRole } from "../../../lib/rbac";
import { authService } from "../services/auth.service";
import type { AuthUserInfo } from "../services/auth.service";

interface UserUpdateRequest {
  id: string;
  displayName?: string;
  role?: string;
  password?: string;
  // null unassigns.
  departmentId?: string | null;
  branchId?: string | null;
  /** Role "agent" only, and needed there: the agent's company in the Customer Database. */
  agentCustomerId?: string | null;
  /** The manager the user reports to (a manager or admin of the company); null clears it. */
  reportsToUserId?: string | null;
}

interface UserUpdateResponse {
  user: AuthUserInfo;
}

export const userUpdate = api(
  { expose: true, auth: true, method: "PATCH", path: "/auth/users/:id", sensitive: true },
  async (req: UserUpdateRequest): Promise<UserUpdateResponse> => {
    const actor = requireRole("admin", "manager");
    const { id, ...patch } = req;
    return { user: await authService.updateUser(id, actor.companyID, actor, patch) };
  },
);
