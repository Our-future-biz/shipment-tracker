import { api } from "encore.dev/api";
import { requireRole } from "../../../lib/rbac";
import { haulierService } from "../services/haulier.service";
import { requireManager } from "../lib/roles";
import type { BlockKind, TruckingHaulierResponse } from "../interfaces/interfaces";
import type { TruckingOpenWork } from "../interfaces/managers.interfaces";

interface TruckingHaulierBlockRequest {
  customerId: string;
  /** Why (3 to 500 characters) */
  reason: string;
  /** Only a FRAUD block holds the haulier's payments, and only another manager lifts it (Owl Council 4, K23) */
  kind: BlockKind;
}

interface TruckingHaulierUnblockRequest {
  customerId: string;
  /** Why (3 to 500 characters) */
  reason: string;
}

// Its trips not done and partner deliveries not done (manager, as the block is): the block dialog lists them, as a block
// leaves them running.
export const truckingHaulierOpenWork = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/hauliers/:customerId/open-work" },
  async ({ customerId }: { customerId: string }): Promise<{ work: TruckingOpenWork[] }> => {
    const { companyID, role } = requireRole();
    requireManager(role, "see what a block leaves running");
    return { work: await haulierService.openWorkList(companyID, customerId) };
  },
);

// Blocks a haulier (manager): it takes no new trip or order until unblocked; what it already has runs on (D25 (c)).
export const truckingHaulierBlock = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/hauliers/:customerId/block" },
  async ({ customerId, reason, kind }: TruckingHaulierBlockRequest): Promise<TruckingHaulierResponse> => {
    const { userID, companyID, role } = requireRole();
    return { haulier: await haulierService.block(companyID, userID, role, customerId, reason, kind) };
  },
);

// Lifts the block (manager), with the reason.
export const truckingHaulierUnblock = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/hauliers/:customerId/unblock" },
  async ({ customerId, reason }: TruckingHaulierUnblockRequest): Promise<TruckingHaulierResponse> => {
    const { userID, companyID, role } = requireRole();
    return { haulier: await haulierService.unblock(companyID, userID, role, customerId, reason) };
  },
);
