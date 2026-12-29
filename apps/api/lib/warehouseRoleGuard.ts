import { APIError, middleware } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { AGENT_ROLE, agentRoleRefusal } from "./agentRole";
import { WAREHOUSE_ROLE, warehouseRoleRefusal } from "./warehouseRole";

/**
 * The guard of a service that is not the warehouse's: asked before every endpoint the web can call. It holds the
 * two accounts that see one part of the app only: the warehouse hand's and the handling agent's (lib/agentRole).
 */
export const warehouseRoleGuard = middleware({ target: { expose: true } }, async (req, next) => {
  const auth = getAuthData();
  const role = auth?.role;
  if (role === WAREHOUSE_ROLE || role === AGENT_ROLE) {
    const meta = req.requestMeta;
    const call = meta?.type === "api-call" ? meta : undefined;
    // The gate's own write of a stamp's day to the shipment goes through (Test Council B2); see lib/warehouseRole.
    const refusal = agentRoleRefusal(role, call?.method, call?.path) ?? warehouseRoleRefusal(role, call?.method, call?.path, auth?.appWrite === true);
    if (refusal) throw APIError.permissionDenied(refusal);
  }
  return next(req);
});
