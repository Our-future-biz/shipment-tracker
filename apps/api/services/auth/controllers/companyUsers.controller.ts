import { api } from "encore.dev/api";
import { requireRole } from "../../../lib/rbac";
import { authService } from "../services/auth.service";
import type { PasswordLinkMade } from "../interfaces/interfaces";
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
    const { role } = requireRole("superadmin");
    return { users: await authService.listUsers(req.companyId, role) };
  },
);

interface CompanyUserCreateRequest {
  companyId: string;
  email: string;
  /** Needed, but for role "agent", which sets its own through the link in the answer: none is taken there. */
  password?: string;
  displayName?: string;
  role?: string;
  departmentId?: string | null;
  branchId?: string | null;
  /** Role "agent" only, and needed there: the agent's company in that company's Customer Database. */
  agentCustomerId?: string | null;
}
interface CompanyUserCreateResponse {
  user: AuthUserInfo;
  /** Role "agent" only: the link through which the agent sets its password. Shown once. */
  passwordLink: PasswordLinkMade | null;
}

export const companyUserCreate = api(
  { expose: true, auth: true, method: "POST", path: "/companies/:companyId/users", sensitive: true },
  async (req: CompanyUserCreateRequest): Promise<CompanyUserCreateResponse> => {
    const actor = requireRole("superadmin");
    const { companyId, ...input } = req;
    return authService.createUser(companyId, actor, input);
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

/** A new password link for a handling agent of any company (see agentPasswordLink.controller). */
export const companyUserPasswordLink = api(
  { expose: true, auth: true, method: "POST", path: "/companies/:companyId/users/:id/password-link", sensitive: true },
  async (req: CompanyUserDeleteRequest): Promise<PasswordLinkMade> => authService.newPasswordLink(req.id, req.companyId, requireRole("superadmin")),
);
