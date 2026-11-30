import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { gateMovementRepository } from "../repositories/gateMovement.repository";
import { gateMovementService } from "../services/gateMovement.service";
import type { GateMovementItem } from "../interfaces/gate.interfaces";

interface GateMovementByTaskRequest {
  taskId: string;
}

interface GateMovementByTaskResponse {
  /** Not sent when the position has no gate record at all. */
  movement?: GateMovementItem;
}

// The gate record of one position, live or archived (reads only). Remeasurement / Release read it
// from the live Gate Log, which leaves out cargo gone more than 30 days and archived records, so
// such a position said "no gate record yet". Same access as the Gate Log.
export const gateMovementByTask = api(
  { expose: true, auth: true, method: "GET", path: "/warehouse-concept/gate-by-task/:taskId" },
  async ({ taskId }: GateMovementByTaskRequest): Promise<GateMovementByTaskResponse> => {
    const companyId = getAuthData()!.companyID;
    const id = await gateMovementRepository.idForTaskAny(taskId, companyId);
    return id ? { movement: await gateMovementService.get(id, companyId) } : {};
  },
);
