import { APIError, api, type Query } from "encore.dev/api";
import { requireRole } from "../../../lib/rbac";
import type { TruckingAuditList } from "../interfaces/managers.interfaces";
import { AUDIT_KEYS } from "../lib/managersAudit";
import { requireManager } from "../lib/roles";
import { truckingManagersAuditService } from "../services/managersAudit.service";

interface TruckingManagersAuditRequest {
  /** A figure of the audit line */
  key: Query<string>;
}

// Trucking → Managers, behind a figure of the audit line (Council Outlay 16, step 7): who, when, on what and why in the
// last 7 days, the newest first, at most 200. Read only; for superadmins, admins and managers.
export const truckingManagersAudit = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/managers-audit" },
  async ({ key }: TruckingManagersAuditRequest): Promise<{ list: TruckingAuditList }> => {
    const actor = requireRole();
    requireManager(actor.role, "open Trucking → Managers");
    const found = AUDIT_KEYS.find((k) => k === key);
    if (!found) throw APIError.invalidArgument(`key must be one of ${AUDIT_KEYS.join(", ")}`);
    return { list: await truckingManagersAuditService.list(actor.companyID, found) };
  },
);
