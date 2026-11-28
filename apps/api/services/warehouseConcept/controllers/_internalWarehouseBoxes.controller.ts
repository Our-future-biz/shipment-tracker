import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { getAuthData } from "~encore/auth";
import { db } from "../db/db";
import { warehouseContainerTable } from "../schemas/warehouseRecords.schema";
import { warehouseSwitchService } from "../services/warehouseSwitch.service";
import { isUuid } from "../../../lib/uuid";

interface WarehouseBoxesRequest {
  /** The Master Jobs asked about; ids that are not uuids are left out. */
  masterJobIds: string[] & MaxLen<50>;
}

/** A warehouse container made from a Master Job, as the desk reads it. */
interface WarehouseBox {
  masterJobId: string;
  /** The container's number as the warehouse holds it. */
  number: string;
  /** The VGM as it was sent: the gross weight, who sent it and when; null while not sent. */
  vgmSent: { kg: number; by: string; at: string } | null;
  /** ISO; null while the box has not gone out. */
  gateOutAt: string | null;
}

interface WarehouseBoxesResponse {
  boxes: WarehouseBox[];
  /** The company works in Warehouse Concept: only then are these its real boxes. */
  switched: boolean;
}

// Internal API of the warehouse for Co-Loading (Test Council S5-Q4, answer (b)): the export boxes made
// from these Master Jobs with the VGM as sent - "Mark VGM as sent" was recorded on the warehouse box
// only, while the sailing's Master Job card shows the VGM closing. READ ONLY. The company is the caller's.
export const _internalWarehouseBoxes = api(
  { expose: false, auth: true, method: "POST", path: "/internal/warehouse-concept/master-job-boxes" },
  async ({ masterJobIds }: WarehouseBoxesRequest): Promise<WarehouseBoxesResponse> => {
    const { companyID } = getAuthData()!;
    const ids = [...new Set(masterJobIds.filter(isUuid))];
    const switched = await warehouseSwitchService.switched(companyID);
    if (!ids.length) return { boxes: [], switched };
    const ct = warehouseContainerTable;
    const rows = await db
      .select({ masterJobId: ct.masterJobId, number: ct.number, vgmSentAt: ct.vgmSentAt, vgmSentBy: ct.vgmSentBy, vgmSentKg: ct.vgmSentKg, gateOutAt: ct.gateOutAt })
      .from(ct)
      .where(and(eq(ct.companyId, companyID), isNull(ct.deletedAt), eq(ct.direction, "Loading"), inArray(ct.masterJobId, ids)))
      .orderBy(ct.createdAt);
    return {
      boxes: rows.map((r) => ({
        masterJobId: r.masterJobId!,
        number: r.number,
        vgmSent: r.vgmSentAt && r.vgmSentKg !== null ? { kg: r.vgmSentKg, by: r.vgmSentBy, at: r.vgmSentAt.toISOString() } : null,
        gateOutAt: r.gateOutAt ? r.gateOutAt.toISOString() : null,
      })),
      switched,
    };
  },
);
