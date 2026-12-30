import { APIError } from "encore.dev/api";
import { shipments } from "~encore/clients";
import { canDecideQuoteInquiry } from "../../../lib/salesPolicy";
import type { Actor } from "../../../lib/rbac";
import { countedTwiceItems } from "../lib/countedTwice";
import { invoiceRepository } from "../repositories/invoice.repository";
import { masterJobCostRepository } from "../repositories/masterJobCost.repository";
import type { CountedTwiceItem } from "../interfaces/interfaces";

/** The most ids one call of Shipments' basics takes. */
const PER_CALL = 500;
const chunks = (ids: string[]): string[][] => Array.from({ length: Math.ceil(ids.length / PER_CALL) }, (_, i) => ids.slice(i * PER_CALL, (i + 1) * PER_CALL));

/** The shipments that may carry one cost twice, to be gone through by hand (lib/countedTwice). It changes nothing. */
class CountedTwiceService {
  async list(actor: Actor): Promise<CountedTwiceItem[]> {
    if (!canDecideQuoteInquiry(actor.role)) throw APIError.permissionDenied("Only a manager sees which shipments may carry a cost twice");
    const found = countedTwiceItems(await masterJobCostRepository.sharesBesideOwnCosts(actor.companyID));
    if (!found.length) return [];
    const shipmentIds = [...new Set(found.map((f) => f.shipmentId))];
    const [jobs, masters, billed] = await Promise.all([
      Promise.all(chunks(shipmentIds).map((ids) => shipments._internalShipmentBasics({ ids }))),
      Promise.all(chunks([...new Set(found.map((f) => f.masterJobId))]).map((ids) => shipments._internalMasterJobBasics({ ids }))),
      invoiceRepository.billedShipmentIds(shipmentIds, actor.companyID),
    ]);
    const jobNumbers = new Map(jobs.flatMap((a) => a.shipments.map((s) => [s.id, s.jobNumber] as const)));
    const mczNumbers = new Map(masters.flatMap((a) => a.masterJobs.map((m) => [m.id, m.mczNumber] as const)));
    return found
      // A shipment deleted since has no costs left to put right.
      .filter((f) => jobNumbers.has(f.shipmentId))
      .map((f) => ({ ...f, mczNumber: mczNumbers.get(f.masterJobId) ?? "", jobNumber: jobNumbers.get(f.shipmentId)!, billed: billed.has(f.shipmentId) }))
      .sort((a, b) => b.mczNumber.localeCompare(a.mczNumber) || a.jobNumber.localeCompare(b.jobNumber) || a.category.localeCompare(b.category));
  }
}

export const countedTwiceService = new CountedTwiceService();
