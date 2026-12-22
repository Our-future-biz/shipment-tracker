import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { requireRole } from "../../../lib/rbac";
import type { GateMovementItem } from "../interfaces/gate.interfaces";
import { gateMovementService } from "../services/gateMovement.service";
import { keepHandover } from "../services/handoverRetention.service";

interface HandoverKeepRequest {
  id: string;
  /** true: keep the hand-over for a claim; false: it is no longer needed. */
  keep: boolean;
  /** Which claim it is kept for, or why it is no longer needed; kept in the record's History. */
  reason: string & MaxLen<1200>; // bytes; the service counts the characters
}

// "Keep for a claim" on a record's hand-over (Review 5, M3): 12 months after the WH release the driver's
// name, ID characters and signature are removed - not while a manager keeps them for a claim. Who, when
// and why are kept; the mark is taken off the same way. Managers only.
export const gateHandoverKeep = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/gate/:id/handover-keep" },
  async ({ id, keep, reason }: HandoverKeepRequest): Promise<{ movement: GateMovementItem }> => {
    const { companyID, userID, role } = requireRole("superadmin", "admin", "manager");
    await keepHandover(id, companyID, userID, role, keep, reason);
    return { movement: await gateMovementService.get(id, companyID) };
  },
);
