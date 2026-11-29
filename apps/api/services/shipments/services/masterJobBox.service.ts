import { APIError } from "encore.dev/api";
import { isUuid } from "../../../lib/uuid";
import { seaPortText } from "../../../lib/geo/carrierPorts";
import { masterJobRepository } from "../repositories/masterJob.repository";
import { masterJobBoxRepository } from "../repositories/masterJobBox.repository";
import { normalizeContainerNumber } from "../lib/cargoProjection";
import { masterJobMode } from "../lib/masterJobKind";
import { containersFromHouses, FULL_LOAD } from "../lib/masterJobSync";
import type { MasterJobBox } from "../interfaces/interfaces";
import { masterJobService } from "./masterJob.service";

// The Master Job as the box's one record (Owl Council 2, L7 / W9): what a warehouse container is made
// from - the Master Job's booking, Master B/L, vessel and its container lines with the houses on each -
// and where the seal recorded at the warehouse's close goes back to.

const MAX_BOXES = 50;

class MasterJobBoxService {
  /**
   * The live Master Jobs among these ids or MCZ numbers, with their container lines as the Master Job's
   * page shows them (a Full Load's from its houses' containers; another's own lines, with the houses
   * that are still on it); unknown ones are left out. Read together: a few queries for up to 50.
   */
  async boxes(companyId: string, q: { ids?: string[]; mczNumbers?: string[] }): Promise<MasterJobBox[]> {
    const ids = new Set((q.ids ?? []).filter(isUuid));
    for (const mcz of (q.mczNumbers ?? []).map((m) => m.trim()).filter(Boolean).slice(0, MAX_BOXES)) {
      const row = await masterJobRepository.findByMczNumber(mcz, companyId);
      if (row) ids.add(row.id);
    }
    const asked = [...ids].slice(0, MAX_BOXES);
    const facts = await masterJobBoxRepository.facts(companyId, asked);
    const byId = new Map(facts.masterJobs.map((m) => [m.id, m]));
    const out: MasterJobBox[] = [];
    for (const id of asked) {
      const m = byId.get(id);
      if (!m) continue;
      const houses = facts.houses.filter((h) => h.masterJobId === id);
      const onMasterJob = new Set(houses.map((h) => h.id));
      const containers =
        m.loadType === FULL_LOAD
          ? containersFromHouses(facts.houseContainers.filter((c) => onMasterJob.has(c.shipmentId)))
          : facts.lines.filter((l) => l.masterJobId === id).map((l) => ({ ...l, shipmentIds: l.shipmentIds.filter((s) => onMasterJob.has(s)) }));
      out.push({
        id: m.id,
        mczNumber: m.mczNumber,
        tradeDirection: m.tradeDirection,
        freightMode: m.freightMode,
        bookingNumber: m.bookingNumber,
        masterBolNumber: m.masterBolNumber,
        vessel: m.vessel,
        voyage: m.voyage,
        // As the Master Job's page words it: an old carrier code's place, by the job's mode (or its houses').
        pod: seaPortText(m.pod, m.freightMode || masterJobMode("", houses)),
        shippingLine: m.shippingLine,
        containers: containers.map((c) => ({ containerNumber: c.containerNumber, sealNumber: c.sealNumber, type: c.type, shipmentIds: [...c.shipmentIds] })),
      });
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
