import { shipments } from "~encore/clients";
import { warehouseTaskRepository } from "../repositories/warehouseTask.repository";
import type { DueInResponse } from "../interfaces/gate.interfaces";

class DueInService {
  /** The jobs due at the warehouse (Shipments' rule) that have no live position yet; a deleted position does not count. */
  async dueIn(companyId: string): Promise<DueInResponse> {
    const { shipments: due, truncated } = await shipments._internalWarehouseDueIn({ companyId });
    if (!due.length) return { jobs: [], truncated };
    const live = new Set(await warehouseTaskRepository.liveShipmentIdsAmong(companyId, due.map((s) => s.shipmentId)));
    return { jobs: due.filter((s) => !live.has(s.shipmentId)), truncated };
  }
}

export const dueInService = new DueInService();
