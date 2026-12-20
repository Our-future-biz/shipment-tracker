import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import type { Actor } from "../../../lib/rbac";
import { addDays } from "../../../lib/businessDate";
import { isWorkingDay, roadDay } from "../../../lib/roadWork";
import { isUuid } from "../../../lib/uuid";
import type { TruckingBellNotice } from "../interfaces/interfaces";
import { ANSWERED_SHOWN_DAYS } from "../lib/managersLimits";
import { answerEvents } from "../repositories/event.repository";
import { BELL_REJECTED_DAYS, answerLines, bellLines, sellListLines, listsEnding } from "../lib/truckingBell";
import { tariffRepository } from "../repositories/tariff.repository";
import { customers } from "~encore/clients";
import { czHolidays } from "../lib/czHolidays";
import { isExpress } from "../lib/notConfirmed";
import { isManager } from "../lib/roles";
import { consignmentRepository } from "../repositories/consignment.repository";
import { tripRepository } from "../repositories/trip.repository";
import { truckingBellRepository } from "../repositories/truckingBell.repository";
import type { TruckingBellKind } from "../schemas/truckingBell.schema";

// The Trucking bell (Owl Council 3, M7): a rejection on the haulier's link, or a transport order
// not confirmed by 14:00 the working day before the pick-up (12:00 for Express), for the user who sent it and the managers.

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
    // A day off chases the next working day's pick-ups all day (Test Council S8-06).
    const day = { ...roadDay(now, holidays), workingDay: isWorkingDay(today, holidays) };
    const trips = await tripRepository.bellTrips(companyId, day.nextWorkingDay, new Date(now.getTime() - BELL_REJECTED_DAYS * 86_400_000));
    const ftl = trips.filter((t) => t.kind === "FTL").map((t) => t.id);
    const [seen, consignments] = await Promise.all([
      truckingBellRepository.seen(companyId, actor.userID, trips.map((t) => t.id)),
      ftl.length ? consignmentRepository.findByTrips(companyId, ftl) : Promise.resolve([]),
    ]);
    const consignmentOf = new Map(consignments.filter((c) => c.tripId).map((c) => [c.tripId!, c.id]));
    // An Express booking's trip is chased from 12:00, as its signal on the Cockpit (one rule: lib/notConfirmed).
    const express = new Set(consignments.filter((c) => c.tripId && isExpress(c.serviceLevel)).map((c) => c.tripId!));
    const viewer = { userId: actor.userID, manager: isManager(actor.role) };
    const lines = bellLines(trips.map((t) => ({ ...t, express: express.has(t.id) })), day, viewer, seen, consignmentOf);
    return [...(await this.answerLines(companyId, actor.userID, now)), ...lines, ...(await this.sellListLines(companyId, viewer, day.today))];
  }

  /** A manager's answers to what the user booked, entered or prepared, of the last 30 days (Council Outlay 16, D15). */
  private async answerLines(companyId: string, userId: string, now: Date): Promise<TruckingBellNotice[]> {
    const events = await answerEvents(companyId, new Date(now.getTime() - ANSWERED_SHOWN_DAYS * 86_400_000), userId);
    return answerLines(events, await truckingBellRepository.seen(companyId, userId, events.map((e) => e.id)));
  }

  /**
   * A customer's contract list ending within 30 days with no next version (Owl Council 3, S8): a line for the
   * customer's sales owner and the managers. The customer's name and owner come from the Customer Database;
   * out of reach, the lines are left out this time (logged).
   */
  private async sellListLines(companyId: string, viewer: { userId: string; manager: boolean }, today: string): Promise<TruckingBellNotice[]> {
    try {
      const tariffs = await tariffRepository.list(companyId, { side: "SELL" });
      const own = tariffs.filter((t) => t.ownerCustomerId);
      if (!own.length) return [];
      const versions = (await tariffRepository.versionSummaries(companyId, own.map((t) => t.id))).filter((v) => v.activatedAt && !v.supersededAt);
      const ending = listsEnding(own, versions, today);
      if (!ending.length) return [];
      // One customer the Customer Database cannot give (deleted, out of reach) leaves out its own name and
      // owner only: every other list's line still shows (Test Council S12-08).
      const customersOf = new Map<string, { name: string; owner: string | null }>();
      for (const id of [...new Set(ending.map((e) => e.customerId))]) {
        try {
          const { customer } = await customers.customerGet({ id });
          customersOf.set(id, { name: customer.companyName, owner: customer.salesOwnerUserId ?? null });
        } catch (err) {
          log.warn("trucking: a customer with a contract list ending was not read for the bell", { customerId: id, error: err instanceof Error ? err.message : String(err) });
        }
      }
      // "Read" is kept by the version that ends (Test Council S12-06).
      const seen = await truckingBellRepository.seen(companyId, viewer.userId, ending.map((e) => e.versionId));
      return sellListLines(
        ending.map((e) => ({ ...e, customerName: customersOf.get(e.customerId)?.name ?? "", salesOwnerUserId: customersOf.get(e.customerId)?.owner ?? null })),
        viewer,
        seen,
      );
    } catch (err) {
      log.warn("trucking: the contract lists ending were not read for the bell", { error: err instanceof Error ? err.message : String(err) });
      return [];
    }
  }

  /** The user has seen these lines ("tripId:kind"; a contract list ending: "versionId:SELL_LIST_ENDING"; an answer: "eventId:ANSWERED"). */
  async markRead(actor: Actor, ids: unknown): Promise<void> {
    if (!Array.isArray(ids) || ids.length > 200) throw APIError.invalidArgument("Give the bell lines read");
    const lines = ids.map((id) => {
      const [tripId, kind] = typeof id === "string" ? id.split(":") : [];
      if (!tripId || !isUuid(tripId) || (kind !== "REJECTED" && kind !== "NOT_CONFIRMED" && kind !== "SELL_LIST_ENDING" && kind !== "ANSWERED")) throw APIError.invalidArgument("Unknown bell line");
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
