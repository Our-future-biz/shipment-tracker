import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import type { Actor } from "../../../lib/rbac";
import { addDays } from "../../../lib/businessDate";
import { roadDay } from "../../../lib/roadWork";
import { isUuid } from "../../../lib/uuid";
import type { TruckingBellNotice } from "../interfaces/interfaces";
import { BELL_REJECTED_DAYS, bellLines } from "../lib/truckingBell";
import { czHolidays } from "../lib/czHolidays";
import { isManager } from "../lib/roles";
import { consignmentRepository } from "../repositories/consignment.repository";
import { tripRepository } from "../repositories/trip.repository";
import { truckingBellRepository } from "../repositories/truckingBell.repository";
import type { TruckingBellKind } from "../schemas/truckingBell.schema";

// The Trucking bell (Owl Council 3, M7): a rejection on the haulier's link, or a transport order
// not confirmed by 14:00 the day before the pick-up, for the user who sent it and the managers.

const MAX_MOBILE = 40;

class TruckingBellService {
  async notices(actor: Actor, now = new Date()): Promise<TruckingBellNotice[]> {
    const companyId = actor.companyID;
    const today = roadDay(now).today;
    let holidays: string[] = [];
    try {
      holidays = await czHolidays(companyId, today, addDays(today, 14), actor.userID);
    } catch (err) {
      log.warn("trucking: company holidays not read for the bell", { error: err instanceof Error ? err.message : String(err) });
    }
    const day = roadDay(now, holidays);
    const trips = await tripRepository.bellTrips(companyId, day.nextWorkingDay, new Date(now.getTime() - BELL_REJECTED_DAYS * 86_400_000));
    const ftl = trips.filter((t) => t.kind === "FTL").map((t) => t.id);
    const [seen, consignments] = await Promise.all([
      truckingBellRepository.seen(companyId, actor.userID, trips.map((t) => t.id)),
      ftl.length ? consignmentRepository.findByTrips(companyId, ftl) : Promise.resolve([]),
    ]);
    const consignmentOf = new Map(consignments.filter((c) => c.tripId).map((c) => [c.tripId!, c.id]));
    return bellLines(trips, day, { userId: actor.userID, manager: isManager(actor.role) }, seen, consignmentOf);
  }

  /** The user has seen these lines ("tripId:kind"). */
  async markRead(actor: Actor, ids: unknown): Promise<void> {
    if (!Array.isArray(ids) || ids.length > 200) throw APIError.invalidArgument("Give the bell lines read");
    const lines = ids.map((id) => {
      const [tripId, kind] = typeof id === "string" ? id.split(":") : [];
      if (!tripId || !isUuid(tripId) || (kind !== "REJECTED" && kind !== "NOT_CONFIRMED")) throw APIError.invalidArgument("Unknown bell line");
      return { tripId, kind: kind as TruckingBellKind };
    });
    await truckingBellRepository.markSeen(actor.companyID, actor.userID, lines);
  }

  /** The mobile the user gives the hauliers on the transport order ("" = none yet). */
  async myMobile(actor: Actor): Promise<string> {
    return (await truckingBellRepository.mobiles(actor.companyID, [actor.userID])).get(actor.userID) ?? "";
  }

  async setMyMobile(actor: Actor, mobile: unknown): Promise<string> {
    const value = typeof mobile === "string" ? mobile.trim() : "";
    if (value.length > MAX_MOBILE) throw APIError.invalidArgument(`The mobile can be at most ${MAX_MOBILE} characters long`);
    if (value && !/^\+?[0-9 ()/-]{6,}$/.test(value)) throw APIError.invalidArgument("Give the mobile as digits, e.g. +420 777 123 456");
    await truckingBellRepository.setMobile(actor.companyID, actor.userID, value);
    return value;
  }
}

export const truckingBellService = new TruckingBellService();
