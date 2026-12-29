import { api } from "encore.dev/api";
import { requireRole } from "../../../lib/rbac";
import { authService } from "../services/auth.service";
import type { AuthUserInfo } from "../services/auth.service";

// Platform-only user management for ANY company. Company admins use /auth/users, which
// is scoped to their own company; these endpoints let a superadmin target a company by id.

interface CompanyUsersListRequest {
  companyId: string;
}
interface CompanyUsersListResponse {
  users: AuthUserInfo[];
}

export const companyUsersList = api(
  { expose: true, auth: true, method: "GET", path: "/companies/:companyId/users" },
  async (req: CompanyUsersListRequest): Promise<CompanyUsersListResponse> => {
    requireRole("superadmin");
    return { users: await authService.listUsers(req.companyId) };
  },
);

interface CompanyUserCreateRequest {
  companyId: string;
  email: string;
  password: string;
  displayName?: string;
  role?: string;
  departmentId?: string | null;
  branchId?: string | null;
  /** Role "agent" only, and needed there: the agent's company in that company's Customer Database. */
  agentCustomerId?: string | null;
}
interface CompanyUserCreateResponse {
  user: AuthUserInfo;
}

export const companyUserCreate = api(
  { expose: true, auth: true, method: "POST", path: "/companies/:companyId/users", sensitive: true },
  async (req: CompanyUserCreateRequest): Promise<CompanyUserCreateResponse> => {
    const actor = requireRole("superadmin");
    const { companyId, ...input } = req;
    const user = await authService.createUser(companyId, actor, input);
    return { user };
  },
);

interface CompanyUserUpdateRequest {
  companyId: string;
  id: string;
  displayName?: string;
  role?: string;
  password?: string;
  // null unassigns.
  departmentId?: string | null;
  branchId?: string | null;
  /** Role "agent" only, and needed there: the agent's company in that company's Customer Database. */
  agentCustomerId?: string | null;
  /** The manager the user reports to (a manager or admin of that company); null clears it. */
  reportsToUserId?: string | null;
}
interface CompanyUserUpdateResponse {
  user: AuthUserInfo;
}

export const companyUserUpdate = api(
  { expose: true, auth: true, method: "PATCH", path: "/companies/:companyId/users/:id", sensitive: true },
  async (req: CompanyUserUpdateRequest): Promise<CompanyUserUpdateResponse> => {
    const actor = requireRole("superadmin");
    const { companyId, id, ...patch } = req;
    return { user: await authService.updateUser(id, companyId, actor, patch) };
  },
);

interface CompanyUserDeleteRequest {
  companyId: string;
  id: string;
}
interface CompanyUserDeleteResponse {
  ok: boolean;
}

export const companyUserDelete = api(
  { expose: true, auth: true, method: "DELETE", path: "/companies/:companyId/users/:id" },
  async (req: CompanyUserDeleteRequest): Promise<CompanyUserDeleteResponse> => {
    await authService.deactivateUser(req.id, req.companyId, requireRole("superadmin"));
    return { ok: true };
  },
);
