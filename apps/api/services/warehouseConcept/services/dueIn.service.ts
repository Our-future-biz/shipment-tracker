import { shipments } from "~encore/clients";
import { warehouseTaskRepository } from "../repositories/warehouseTask.repository";
import type { DueInResponse } from "../interfaces/gate.interfaces";
import type { WarehouseDueInShipment } from "../../shipments/interfaces/interfaces";

/** Most jobs the list shows, and the page Shipments is asked for. */
export const DUE_IN_SHOWN = 500;
/** Most pages one request reads, so it cannot run away. */
export const DUE_IN_MAX_PAGES = 10;

class DueInService {
  /**
   * The jobs due at the warehouse (Shipments' rule) that have no live position yet; a deleted position does not count.
   * Live positions are dropped page by page, so the earliest due jobs being positions already never hides later ones.
   * `truncated`: more due jobs exist than are listed.
   */
  async dueIn(companyId: string): Promise<DueInResponse> {
    const jobs: WarehouseDueInShipment[] = [];
    let offset = 0;
    for (let page = 0; page < DUE_IN_MAX_PAGES; page++) {
      const { shipments: due, truncated: more } = await shipments._internalWarehouseDueIn({ companyId, limit: DUE_IN_SHOWN, offset });
      if (due.length) {
        const live = new Set(await warehouseTaskRepository.liveShipmentIdsAmong(companyId, due.map((s) => s.shipmentId)));
        jobs.push(...due.filter((s) => !live.has(s.shipmentId)));
      }
      if (jobs.length > DUE_IN_SHOWN) return { jobs: jobs.slice(0, DUE_IN_SHOWN), truncated: true };
      if (!more) return { jobs, truncated: false };
      if (jobs.length === DUE_IN_SHOWN) return { jobs, truncated: true };
      offset += due.length;
    }
    return { jobs, truncated: true };
  }
}

export const dueInService = new DueInService();
