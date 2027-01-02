import { userEmailOf } from "../../../lib/companyUsers";
import type { CoverMasterJobNotice, CoverNotesNotice } from "../interfaces/interfaces";
import { coverMasterJobNotices, coverNotices } from "../lib/coverBell";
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
  /** The shipments, with their open to-dos if any, and the master jobs somebody else made this user cover lately (lib/coverBell). */
  async forMe(companyId: string, userId: string, now = Date.now()): Promise<{ notices: CoverNotesNotice[]; masterJobs: CoverMasterJobNotice[] }> {
    const email = (await userEmailOf(userId).catch(() => "")).trim().toLowerCase();
    if (!email) return { notices: [], masterJobs: [] };
    const since = new Date(now - BELL_KEEP_DAYS * DAY_MS);
    const [rows, masterJobs] = await Promise.all([
      coverBellRepository.assignments(companyId, userId, email, since, LIMIT),
      coverBellRepository.masterJobAssignments(companyId, userId, email, since, LIMIT),
    ]);
    if (rows.length + masterJobs.length === 0) return { notices: [], masterJobs: [] };
    // Who made the change reads by name (the e-mail for a user with none), as the bell's other lines do
    // (mock test of 21 Nov; review of system-22). The user's own e-mail above stays one: it finds their shipments.
    const [openNotes, users] = await Promise.all([coverBellRepository.openNotes(companyId, [...new Set(rows.map((r) => r.shipmentId))]), userNames()]);
    const names = await withSuperadminNames(users, [...rows, ...masterJobs].flatMap((r) => r.userId ?? []));
    const me = { userId, email };
    return { notices: coverNotices(rows, openNotes, me, names), masterJobs: coverMasterJobNotices(masterJobs, me, names) };
  }

  /** The user opened the shipment's Notes To-Do tab: what they were made to cover so far is seen. */
  async markRead(shipmentId: string, companyId: string, userId: string): Promise<void> {
    await shipmentService.requireLive(shipmentId, companyId);
    await coverBellRepository.markRead(companyId, userId, [shipmentId]);
  }

  /** The user opened the bell's line of these shipments or master jobs, one or a whole hand-over: it is seen. One gone since is left out. */
  async markAllRead(shipmentIds: readonly string[], masterJobIds: readonly string[], companyId: string, userId: string): Promise<void> {
    await coverBellRepository.markRead(companyId, userId, [...new Set(shipmentIds.filter(isUuid))]);
    await coverBellRepository.markMasterJobsRead(companyId, userId, [...new Set(masterJobIds.filter(isUuid))]);
  }
}

export const coverBellService = new CoverBellService();
