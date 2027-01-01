import type { SailingsToLookAt } from "../interfaces/interfaces";
import { canManageServices } from "../lib/coLoadingService";
import { redMarks } from "../lib/coLoadingToday";
import { keptBoard } from "./coLoadingBoardKept";
import { coLoadingSailingService } from "./coLoadingSailing.service";
import { rightNow } from "../lib/coLoadingClock";
import { coLoadingServiceService } from "./coLoadingService.service";

/** How many sailings the bell names. */
export const NAMED_IN_BELL = 3;

// The bell about a box (Council Outlay 19, K5): the sailings with a red mark on the board, for managers and for the
// coordinators of their services. Nobody marks it as read: it goes away when its cause does.
class CoLoadingLookService {
  async forBell(actor: { userID: string; companyID: string; role?: string | null }): Promise<SailingsToLookAt> {
    const none = { count: 0, sailings: [] };
    const services = await coLoadingServiceService.list(actor.companyID, "user");
    const own = canManageServices(actor.role ?? "") ? services : services.filter((s) => s.coordinatorIds.includes(actor.userID));
    if (own.length === 0) return none;
    const board = await keptBoard(actor.companyID, () => coLoadingSailingService.board(actor.companyID));
    const { day: today, time } = rightNow();
    const mine = new Set(own.map((s) => s.id));
    const red = [...board.sailings, ...board.onTheWater].flatMap((s) => {
      const marks = mine.has(s.serviceId) ? redMarks(s, today, time) : [];
      return marks.length > 0 ? [{ sailingId: s.id, serviceId: s.serviceId, sailing: [s.vessel, s.voyage].filter(Boolean).join(" "), service: s.serviceLabel, marks }] : [];
    });
    // A cancelled one is off the lists, but what its steps could not write is still to be put right by hand.
    for (const c of board.cancelledToTell ?? []) {
      const service = own.find((o) => o.id === c.serviceId);
      if (service && (c.toPutRight ?? 0) > 0) red.push({ sailingId: c.id, serviceId: c.serviceId, sailing: c.name, service: service.name, marks: [`Cancelled, ${c.toPutRight} to put right by hand`] });
    }
    return { count: red.length, sailings: red.slice(0, NAMED_IN_BELL) };
  }
}

export const coLoadingLookService = new CoLoadingLookService();
