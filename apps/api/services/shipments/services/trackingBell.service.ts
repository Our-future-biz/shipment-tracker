import { userEmailOf } from "../../../lib/companyUsers";
import type { TrackingBellNotice } from "../interfaces/interfaces";
import { BELL_DATE_FIELDS, datesMovedNotices, notToldNotices, onePerMasterJob, proposedNotices } from "../lib/trackingBell";
import { BELL_KEEP_DAYS, BELL_READ_KEEP_DAYS } from "../lib/trackingThresholds";
import { userNames } from "../../../lib/userNames";
import { isUuid } from "../../../lib/uuid";
import { withSuperadminNames } from "../../../lib/superadminNames";
import { trackingBellRepository } from "../repositories/trackingBell.repository";
import { shipmentService } from "./shipment.service";

const DAY_MS = 86_400_000;
/** Read before a master job's shipments are made one line: one new ETA of a large one must not push out everything else. */
const LIMIT = 2000;
const SHOWN = 100;

class TrackingBellService {
  /** What the bell tells this user about the dates of their shipments, the newest first. */
  async notices(companyId: string, userId: string, now = Date.now()): Promise<TrackingBellNotice[]> {
    const email = (await userEmailOf(userId).catch(() => "")).trim().toLowerCase();
    if (!email) return [];
    const [moved, proposed, told, names] = await Promise.all([
      trackingBellRepository.datesMoved(companyId, userId, email, BELL_DATE_FIELDS, new Date(now - BELL_KEEP_DAYS * DAY_MS), new Date(now - BELL_READ_KEEP_DAYS * DAY_MS), LIMIT),
      trackingBellRepository.proposed(companyId, userId, email, LIMIT),
      trackingBellRepository.latestToldOnOwnShipments(companyId, userId, email, LIMIT),
      // Who moved a date reads by name (the e-mail when a user has none; mock test of 21 Nov). The
      // user's own e-mail above stays an e-mail: it finds their shipments.
      userNames(),
    ]);
    const [everybody, toldShipments, lastChange] = await Promise.all([
      withSuperadminNames(names, moved.map((m) => m.userId)),
      trackingBellRepository.toldShipments(companyId, [...new Set(moved.map((m) => m.shipmentId))]),
      trackingBellRepository.lastChanges(companyId, told.map((t) => t.shipmentId), BELL_DATE_FIELDS),
    ]);
    const notices = [...datesMovedNotices(moved, everybody, toldShipments, userId), ...proposedNotices(proposed), ...notToldNotices(told, lastChange)];
    return onePerMasterJob(notices, await trackingBellRepository.masterJobsOf(companyId, [...new Set(notices.map((n) => n.shipmentId))]))
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, SHOWN);
  }

  /** The user opened the shipment's Tracking tab: what came so far is no longer new. */
  async markRead(shipmentId: string, companyId: string, userId: string): Promise<void> {
    await shipmentService.requireLive(shipmentId, companyId);
    await trackingBellRepository.markRead(companyId, userId, [shipmentId]);
  }

  /** The user opened a line about several shipments of a master job. */
  async markManyRead(shipmentIds: readonly string[], companyId: string, userId: string): Promise<void> {
    await trackingBellRepository.markRead(companyId, userId, [...new Set(shipmentIds.filter(isUuid))]);
  }
}

export const trackingBellService = new TrackingBellService();
