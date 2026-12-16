import { APIError } from "encore.dev/api";
import { gateMovementRepository } from "../repositories/gateMovement.repository";
import { containerRepository } from "../repositories/warehouseRecords.repository";
import { stockCountRepository } from "../repositories/stockCount.repository";
import { stockLineRepository } from "../repositories/warehouseStock.repository";
import { shipmentOutboxRepository } from "../repositories/shipmentOutbox.repository";
import { gateEventOutboxRepository } from "../repositories/gateEventOutbox.repository";
import { WAIVER_EVENT, waiversOf, type WaiverRow } from "./lineSettlement";
import { gateOutOverridesOf, type GateOutOverrideRow } from "./containerSeam";
import { missingAfterCounts, type MissingAfterCount } from "./stockCount";
import { pragueDate, pragueDayStart } from "./storage";
import { STALE_PENDING_MINUTES } from "./shipmentOutbox.service";

/** How many of the newest counts the "missing after count" list reads. */
const COUNTS_READ = 60;

/**
 * The month asked (YYYY-MM, months 01-12); none asked is this month in Prague. Anything else is refused: "2026-13" is
 * no month (WHC-2062), and answering it with this month's list showed a month nobody asked for under the one typed.
 */
export const monthOf = (month: string | undefined, now: Date): string => {
  if (!month) return pragueDate(now).slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw APIError.invalidArgument("Month must be YYYY-MM, 01–12");
  return month;
};

// The lists on Warehouse Concept → Managers beside the cockpit: the month's waivers and gate-out
// overrides, what a stock count did not find, and the hand-overs that failed for good. Read only.
class ManagersListsService {
  /**
   * The month's waiver list (Owl Council 2, F6; Test Council S4-04). Only records changed since the
   * month began are read: a waiver made in it changed its record then (review of fix step 4: every
   * record ever waived was read, its whole history, on each load).
   */
  async waivers(companyId: string, month?: string, now = new Date()): Promise<{ month: string; rows: WaiverRow[]; totalCzk: number; standing: number }> {
    const wanted = monthOf(month, now);
    const movements = await gateMovementRepository.withEventKind(companyId, WAIVER_EVENT, pragueDayStart(`${wanted}-01`));
    return { month: wanted, ...waiversOf(movements, wanted, pragueDate) };
  }

  /** The month's export boxes a manager let out with something missing (Test Council S5-14). */
  async gateOutOverrides(companyId: string, month?: string, now = new Date()): Promise<{ month: string; rows: GateOutOverrideRow[] }> {
    const wanted = monthOf(month, now);
    const containers = await containerRepository.listForCompany(companyId, 5000);
    return { month: wanted, rows: gateOutOverridesOf(containers, wanted, pragueDate) };
  }

  /** The stock lines a finished count did not find, still on hand, that no later count found (Test Council S5-Q5 (c)). */
  async missingAfterCount(companyId: string): Promise<MissingAfterCount[]> {
    const [counts, open] = await Promise.all([stockCountRepository.recent(companyId, COUNTS_READ), stockLineRepository.listOpen(companyId)]);
    return missingAfterCounts(
      counts,
      open.map((l) => ({ id: l.id, movementId: l.movementId, job: l.job, customer: l.customer, pieces: l.pieces, location: l.location, status: l.status, closedAt: l.closedAt })),
    );
  }

  /** How many hand-overs wait for a manager to send them again (Owl Council 2, T10). */
  async handoversForMe(companyId: string): Promise<{ shipmentUpdatesFailed: number; truckingFailed: number }> {
    const [shipments, trucking] = await Promise.all([shipmentOutboxRepository.unsentHealth(STALE_PENDING_MINUTES, companyId), gateEventOutboxRepository.unsentHealth(STALE_PENDING_MINUTES, companyId)]);
    return { shipmentUpdatesFailed: shipments.failed, truckingFailed: trucking.failed };
  }
}

export const managersListsService = new ManagersListsService();
