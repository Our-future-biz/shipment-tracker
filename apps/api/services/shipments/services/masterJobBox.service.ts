import { APIError } from "encore.dev/api";
import { isUuid } from "../../../lib/uuid";
import { seaPortText } from "../../../lib/geo/carrierPorts";
import { masterJobRepository } from "../repositories/masterJob.repository";
import { masterJobBoxRepository } from "../repositories/masterJobBox.repository";
import { normalizeContainerNumber } from "../lib/cargoProjection";
import { isCancelledStatus } from "../lib/fieldDefaults";
import { masterJobMode } from "../lib/masterJobKind";
import { containersFromHouses, FULL_LOAD } from "../lib/masterJobSync";
import type { MasterJobBox, SealBackAnswer, SealsBefore } from "../interfaces/interfaces";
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
        houses: houses.map((h) => ({ shipmentId: h.id, jobNumber: h.jobNumber, cancelled: isCancelledStatus(h.status) })),
      });
    }
    return out;
  }

  /**
   * The seal recorded at the warehouse's close, onto the Master Job's container line of that number -
   * and, through the Master Job's own save, onto the houses on it. The app's own write, as the user
   * closing. Answers what the line held before, and its houses otherwise than the line (the warehouse keeps both, for the
   * void of the close to put them back); refused when the Master Job has no such container.
   */
  async sealBack(companyId: string, userId: string, masterJobId: string, containerNumber: string, seal: string): Promise<SealBackAnswer> {
    if (!isUuid(masterJobId)) throw APIError.notFound("Master job not found");
    const number = normalizeContainerNumber(containerNumber);
    const clean = seal.trim().slice(0, 500);
    if (!number || !clean) throw APIError.invalidArgument("Name the container and the seal");
    const masterJob = await masterJobRepository.getByIdForCompany(masterJobId, companyId);
    if (!masterJob) throw APIError.notFound("Master job not found");
    const had = await masterJobService.setContainerSeal(masterJob.id, companyId, number, clean, userId);
    if (!had) throw APIError.failedPrecondition(`Master job ${masterJob.mczNumber} has no container ${containerNumber} — add it there, then send the seal again`);
    return { mczNumber: masterJob.mczNumber, previous: had.previous, onShipments: [...had.onShipments] };
  }

  /**
   * The seal of a close the warehouse voided, off the Master Job's container line of that number and off the houses that
   * hold it, with what the office had there before the close put back (`back`). Answers what the line held: another seal than this one stays. Asked again, or for a container the Master Job
   * does not list, there is nothing to take off.
   */
  async sealOff(companyId: string, userId: string, masterJobId: string, containerNumber: string, seal: string, back?: SealsBefore): Promise<SealBackAnswer> {
    if (!isUuid(masterJobId)) throw APIError.notFound("Master job not found");
    const number = normalizeContainerNumber(containerNumber);
    const clean = seal.trim();
    if (!number || !clean) throw APIError.invalidArgument("Name the container and the seal");
    const masterJob = await masterJobRepository.getByIdForCompany(masterJobId, companyId);
    if (!masterJob) throw APIError.notFound("Master job not found");
    const { previous, onShipments } = await masterJobService.clearContainerSeal(masterJob.id, companyId, number, clean, userId, back);
    return { mczNumber: masterJob.mczNumber, previous, onShipments: [...onShipments] };
  }
}

export const masterJobBoxService = new MasterJobBoxService();
