import { APIError, api, type Query } from "encore.dev/api";
import { requireRole } from "../../../lib/rbac";
import type { FileDownload } from "../interfaces/interfaces";
import type { TruckingAuditList } from "../interfaces/managers.interfaces";
import { AUDIT_KEYS } from "../lib/managersAudit";
import { requireManager } from "../lib/roles";
import { truckingManagersAuditService, type AuditAsk } from "../services/managersAudit.service";

interface TruckingManagersAuditRequest {
  /** A figure of the audit line; every one when left out */
  key?: Query<string>;
  /** The Prague days, YYYY-MM-DD, both included; the last 7 days when left out */
  from?: Query<string>;
  to?: Query<string>;
}

/** The manager who asks, and what for. */
function asked({ key, from, to }: TruckingManagersAuditRequest): { companyId: string; ask: AuditAsk } {
  const actor = requireRole();
  requireManager(actor.role, "open Trucking → Managers");
  const found = key ? AUDIT_KEYS.find((k) => k === key) : null;
  if (found === undefined) throw APIError.invalidArgument(`key must be one of ${AUDIT_KEYS.join(", ")}`);
  return { companyId: actor.companyID, ask: { key: found, from, to } };
}

// Trucking → Managers, behind the audit line (Council Outlay 16, step 7; Owl Council 4, K25): who, when, on what and why in
// the last 7 days or in any period, the newest first, at most 200. Read only; for superadmins, admins and managers.
export const truckingManagersAudit = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/managers-audit" },
  async (req: TruckingManagersAuditRequest): Promise<{ list: TruckingAuditList }> => {
    const { companyId, ask } = asked(req);
    return { list: await truckingManagersAuditService.list(companyId, ask) };
  },
);

// The same list as an Excel workbook (sheets Audit, Figures), at most 10,000 rows. For superadmins, admins and managers.
export const truckingManagersAuditExport = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/managers-audit/export" },
  async (req: TruckingManagersAuditRequest): Promise<{ file: FileDownload }> => {
    const { companyId, ask } = asked(req);
    return { file: await truckingManagersAuditService.exportList(companyId, ask) };
  },
);
