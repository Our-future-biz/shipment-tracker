import { userEmailOf } from "../../../lib/companyUsers";
import type { CoverNotesNotice } from "../interfaces/interfaces";
import { coverNotices } from "../lib/coverBell";
import { BELL_KEEP_DAYS } from "../lib/trackingThresholds";
import { userNames } from "../../../lib/userNames";
import { withSuperadminNames } from "../../../lib/superadminNames";
import { coverBellRepository } from "../repositories/coverBell.repository";
import { isUuid } from "../../../lib/uuid";
import { shipmentService } from "./shipment.service";

const DAY_MS = 86_400_000;
// The changes read at most: several hand-overs of the most jobs one takes (lib/handOver HAND_OVER_MAX_JOBS), with the
// jobs of their master jobs. The controller's MaxLen of the ids marked as read is the same.
const LIMIT = 1000;

class CoverBellService {
  /** The shipments somebody else made this user cover lately, with their open to-dos if any (lib/coverBell). */
  async forMe(companyId: string, userId: string, now = Date.now()): Promise<CoverNotesNotice[]> {
    const email = (await userEmailOf(userId).catch(() => "")).trim().toLowerCase();
    if (!email) return [];
    const rows = await coverBellRepository.assignments(companyId, userId, email, new Date(now - BELL_KEEP_DAYS * DAY_MS), LIMIT);
    if (rows.length === 0) return [];
    // Who made the change reads by name (the e-mail for a user with none), as the bell's other lines do
    // (mock test of 21 Nov; review of system-22). The user's own e-mail above stays one: it finds their shipments.
    const [openNotes, names] = await Promise.all([coverBellRepository.openNotes(companyId, [...new Set(rows.map((r) => r.shipmentId))]), userNames()]);
    return coverNotices(rows, openNotes, { userId, email }, await withSuperadminNames(names, rows.map((r) => r.userId)));
  }

  /** The user opened the shipment's Notes To-Do tab: what they were made to cover so far is seen. */
  async markRead(shipmentId: string, companyId: string, userId: string): Promise<void> {
    await shipmentService.requireLive(shipmentId, companyId);
    await coverBellRepository.markRead(companyId, userId, [shipmentId]);
  }

  /** The user opened the bell's line of these shipments, one or a whole hand-over: it is seen. One gone since is left out. */
  async markAllRead(shipmentIds: readonly string[], companyId: string, userId: string): Promise<void> {
    await coverBellRepository.markRead(companyId, userId, [...new Set(shipmentIds.filter(isUuid))]);
  }
}

export const coverBellService = new CoverBellService();
