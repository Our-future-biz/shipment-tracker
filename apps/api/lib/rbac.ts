import { APIError } from "encore.dev/api";
import { getAuthData } from "~encore/auth";

// Roles are stored as a flat string on app_user:
//   superadmin — platform operator; manages companies and users across ALL companies.
//                Belongs to the internal "platform" company. Only a handful of these exist.
//   admin      — full control within their OWN company, including user management
//   manager    — day-to-day operations + limited user management (standard users only)
//   user       — operational access, no user management
//   warehouse  — a warehouse hand: works in Warehouse Concept only, once the company is switched to it;
//                every other service refuses the role (lib/warehouseRole). Owl Council 2, M5.
export const ROLES = ["superadmin", "admin", "manager", "user", "warehouse"] as const;
export type Role = (typeof ROLES)[number];

// Company-level roles a company admin can assign; superadmin is never assignable via the API.
export const COMPANY_ROLES = ["admin", "manager", "user", "warehouse"] as const;

export function isCompanyRole(value: string): boolean {
  return (COMPANY_ROLES as readonly string[]).includes(value);
}

// admin and superadmin both have "admin-level" authority (may assign roles, act on
// elevated accounts). manager and user do not.
export function isAdminLevel(role: string): boolean {
  return role === "admin" || role === "superadmin";
}

export interface Actor {
  userID: string;
  companyID: string;
  role: string;
}

// Returns the authenticated actor, or throws 403 if their role isn't allowed.
// Always derives identity from the signed token — never from request input.
export function requireRole(...allowed: Role[]): Actor {
  const auth = getAuthData();
  if (!auth) {
    throw APIError.unauthenticated("Not authenticated");
  }
  if (allowed.length > 0 && !allowed.includes(auth.role as Role)) {
    throw APIError.permissionDenied("You do not have permission to perform this action");
  }
  return auth;
}

/**
 * Whether a user of this role sees the concept modules (Warehouse Concept, Trucking Concept): the
 * server twin of the web's canSeeConcepts (apps/web/src/lib/concepts.ts) - superadmins only.
 */
export const seesConcepts = (role: string | null | undefined): boolean => role === "superadmin";

/**
 * Why a call to a concept module's own endpoints is refused for this role, or null when it goes
 * through (Owl Council 2, C2 / T1; Council Outlay 15, P1). The menu hides a concept module from
 * everybody who does not see it; this is the same rule on the server, asked once for every exposed
 * endpoint of the module (its encore.service.ts). An endpoint's own role check comes after it.
 */
export const conceptCallRefusal = (role: string | null | undefined, module = "Warehouse Concept"): string | null =>
  seesConcepts(role) ? null : `${module} is a prototype and is not open to your account.`;
