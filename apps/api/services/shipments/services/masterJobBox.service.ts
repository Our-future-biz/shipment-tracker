import { APIError } from "encore.dev/api";
import { isUuid } from "../../../lib/uuid";
import { masterJobRepository } from "../repositories/masterJob.repository";
import { normalizeContainerNumber } from "../lib/cargoProjection";
import { masterJobService } from "./masterJob.service";

// The Master Job as the box's one record (Owl Council 2, L7 / W9): what a warehouse container is made
// from - the Master Job's booking, Master B/L, vessel and its container lines with the houses on each -
// and where the seal recorded at the warehouse's close goes back to.

/** A Master Job as a warehouse container reads it. */
export interface MasterJobBox {
  id: string;
  mczNumber: string;
  /** Import / Export, as the Master Job holds it. */
  tradeDirection: string;
  freightMode: string;
  bookingNumber: string;
  masterBolNumber: string;
  vessel: string;
  voyage: string;
  pod: string;
  shippingLine: string;
  /** Its containers, with the houses (shipment ids) on each. */
  containers: { containerNumber: string; sealNumber: string; type: string; shipmentIds: string[] }[];
}

const MAX_BOXES = 50;

class MasterJobBoxService {
  /** The live Master Jobs among these ids or MCZ numbers, with their container lines; unknown ones are left out. */
  async boxes(companyId: string, q: { ids?: string[]; mczNumbers?: string[] }): Promise<MasterJobBox[]> {
    const ids = new Set((q.ids ?? []).filter(isUuid));
    for (const mcz of (q.mczNumbers ?? []).map((m) => m.trim()).filter(Boolean).slice(0, MAX_BOXES)) {
      const row = await masterJobRepository.findByMczNumber(mcz, companyId);
      if (row) ids.add(row.id);
    }
    const out: MasterJobBox[] = [];
    for (const id of [...ids].slice(0, MAX_BOXES)) {
      try {
        const d = await masterJobService.get(id, companyId);
        const m = d.masterJob;
        out.push({
          id: m.id,
          mczNumber: m.mczNumber,
          tradeDirection: m.tradeDirection ?? "",
          freightMode: m.freightMode ?? "",
          bookingNumber: m.bookingNumber ?? "",
          masterBolNumber: m.masterBolNumber ?? "",
          vessel: m.vessel ?? "",
          voyage: m.voyage ?? "",
          pod: m.pod ?? "",
          shippingLine: m.shippingLine ?? "",
          containers: d.containers.map((c) => ({ containerNumber: c.containerNumber, sealNumber: c.sealNumber, type: c.type, shipmentIds: [...c.shipmentIds] })),
        });
      } catch (err) {
        if (err instanceof APIError && err.code === "not_found") continue;
        throw err;
      }
    }
    return out;
  }

  /**
   * The seal recorded at the warehouse's close, onto the Master Job's container line of that number -
   * and, through the Master Job's own save, onto the houses on it. The app's own write, as the user
   * closing. Answers what the line held before; refused when the Master Job has no such container.
   */
  async sealBack(companyId: string, userId: string, masterJobId: string, containerNumber: string, seal: string): Promise<{ mczNumber: string; previous: string }> {
    if (!isUuid(masterJobId)) throw APIError.notFound("Master job not found");
    const number = normalizeContainerNumber(containerNumber);
    const clean = seal.trim().slice(0, 500);
    if (!number || !clean) throw APIError.invalidArgument("Name the container and the seal");
    const d = await masterJobService.get(masterJobId, companyId);
    const line = d.containers.find((c) => normalizeContainerNumber(c.containerNumber) === number);
    if (!line) throw APIError.failedPrecondition(`Master job ${d.masterJob.mczNumber} has no container ${containerNumber} — add it there, then send the seal again`);
    const previous = line.sealNumber;
    if (previous.trim() !== clean) {
      const lines = d.containers.map((c) => ({ ...(c.id ? { id: c.id } : {}), containerNumber: c.containerNumber, sealNumber: c === line ? clean : c.sealNumber, type: c.type, shipmentIds: [...c.shipmentIds] }));
      await masterJobService.setContainers(masterJobId, companyId, lines, userId);
    }
    return { mczNumber: d.masterJob.mczNumber, previous };
  }
}

export const masterJobBoxService = new MasterJobBoxService();
