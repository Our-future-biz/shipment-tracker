import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { customers } from "~encore/clients";
import { compareJobNumbers } from "../../../lib/jobNumber";
import { withSuperadminNames } from "../../../lib/superadminNames";
import { userNames } from "../../../lib/userNames";
import { isUuid } from "../../../lib/uuid";
import type { MasterJobCustomersRecorded, MasterJobCustomersToTell } from "../interfaces/interfaces";
import type { NoticeDates } from "../lib/customerNotice";
import { customerToTell, type Party } from "../lib/customersToTell";
import { isCancelledStatus } from "../lib/fieldDefaults";
import { changedRefusal } from "../lib/writtenValues";
import { coLoadingSailingRepository } from "../repositories/coLoadingSailing.repository";
import { masterJobRepository } from "../repositories/masterJob.repository";
import { shipmentRepository } from "../repositories/shipment.repository";
import { shipmentCustomerNoticeRepository } from "../repositories/shipmentCustomerNotice.repository";
import { shipmentTrackingEventRepository } from "../repositories/shipmentTrackingEvent.repository";
import type { MasterJobRecord } from "../schemas/masterJob.schema";
import type { ShipmentRecord } from "../schemas/shipment.schema";
import { customerNoticeService } from "./customerNotice.service";

/** One customer the person says was told, with what the page showed them. */
export interface ToldCustomer {
  shipmentId: string;
  kind: string;
  party: string;
  /** The company's name as shown. */
  shownTo?: string;
  dates: NoticeDates;
  /** The notice telling the same already that the person was shown, "" for none. */
  seenTold: string;
}

// The customers of a master job's shipments to tell (Council Outlay 17, H3): one list for all of them, each told in a
// message of their own, so nobody sees another's name. The app sends nothing (D17): it keeps the person's word.
class MasterJobCustomersService {
  async toTell(id: string, companyId: string): Promise<MasterJobCustomersToTell> {
    const masterJob = await this.require(id, companyId);
    const houses = (await shipmentRepository.findByMasterJobId(masterJob.id, companyId)).filter((h) => !isCancelledStatus(h.status)).sort((a, b) => compareJobNumbers(a.jobNumber, b.jobNumber));
    const ids = houses.map((h) => h.id);
    const [told, rolled, behind, parties, names] = await Promise.all([
      shipmentCustomerNoticeRepository.latestPerShipment(ids, companyId),
      shipmentTrackingEventRepository.ofKinds(ids, companyId, ["rolled"]),
      coLoadingSailingRepository.leftBehindOf(masterJob.id, companyId),
      this.partiesOf(houses),
      userNames(),
    ]);
    const everybody = await withSuperadminNames(names, [...told.values()].map((n) => n.toldById));
    const rolledAt = new Map<string, Date>();
    for (const e of rolled) {
      const known = rolledAt.get(e.shipmentId);
      if (!e.resolvedAt && (!known || e.createdAt > known)) rolledAt.set(e.shipmentId, e.createdAt);
    }
    return {
      partiesRead: parties !== null,
      customers: houses.map((h) =>
        customerToTell(h, {
          told: told.get(h.id),
          rolledAt: rolledAt.get(h.id) ?? null,
          leftBehind: behind.has(h.id),
          parties: parties ?? new Map(),
          nameOf: (userId) => (userId ? (everybody.get(userId) ?? "") : ""),
        }),
      ),
    };
  }

  /**
   * Records these customers as told, each as a notice of its own shipment (customerNotice.service): one refused - told
   * the same meanwhile - does not hold up the others, and is answered with the reason.
   */
  async record(id: string, companyId: string, userId: string, input: { channel: string; note?: string; told: readonly ToldCustomer[] }): Promise<MasterJobCustomersRecorded> {
    const masterJob = await this.require(id, companyId);
    if (input.told.length === 0) throw APIError.invalidArgument("Tick the customers you told");
    const houses = new Map((await shipmentRepository.findByMasterJobId(masterJob.id, companyId)).map((h) => [h.id, h]));
    const told = [...new Map(input.told.map((t) => [t.shipmentId, t])).values()];
    // One taken off it meanwhile: the list is looked at again first.
    if (told.some((t) => !houses.has(t.shipmentId))) throw APIError.aborted(changedRefusal(masterJob.mczNumber));
    const answer: MasterJobCustomersRecorded = { recorded: 0, notRecorded: [], notLogged: [] };
    for (const { shipmentId, ...notice } of told) {
      try {
        const row = await customerNoticeService.record(shipmentId, companyId, userId, { ...notice, channel: input.channel, note: input.note });
        answer.recorded += 1;
        if (row.notLogged) answer.notLogged.push(row.notLogged);
      } catch (err) {
        if (!(err instanceof APIError)) throw err;
        const already = (err.details as { alreadyTold?: { id?: string } } | undefined)?.alreadyTold?.id ?? "";
        answer.notRecorded.push({ shipmentId, jobNumber: houses.get(shipmentId)!.jobNumber, why: err.message, alreadyTold: already });
      }
    }
    return answer;
  }

  /** The shipments' customers and consignees in the Customer Database; null when it could not be asked. */
  private async partiesOf(houses: readonly ShipmentRecord[]): Promise<Map<string, Party> | null> {
    const ids = [...new Set(houses.flatMap((h) => [h.customerId, h.consigneeId]).filter((p): p is string => !!p))];
    if (ids.length === 0) return new Map();
    try {
      const { customers: found } = await customers._internalCustomerRefs({ customerIds: ids });
      return new Map(found.map((c) => [c.id, { roles: c.roles ?? [] }]));
    } catch (err) {
      log.warn(err, "master job: whether its customers are agents could not be read");
      return null;
    }
  }

  private async require(id: string, companyId: string): Promise<MasterJobRecord> {
    const masterJob = isUuid(id) ? await masterJobRepository.getByIdForCompany(id, companyId) : null;
    if (!masterJob) throw APIError.notFound("Master job not found");
    return masterJob;
  }
}

export const masterJobCustomersService = new MasterJobCustomersService();
