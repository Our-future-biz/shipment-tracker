import type { CoLoadingBoard, SailingsToLookAt } from "../interfaces/interfaces";
import { canManageServices } from "../lib/coLoadingService";
import { redMarks } from "../lib/coLoadingToday";
import { coLoadingSailingService } from "./coLoadingSailing.service";
import { rightNow } from "../lib/coLoadingClock";
import { coLoadingServiceService } from "./coLoadingService.service";

/** How long one reading of the company's board answers every bell of it: many people's bells ask at the same moment. */
export const BOARD_KEPT_MS = 30_000;
/** How many sailings the bell names. */
export const NAMED_IN_BELL = 3;

const boards = new Map<string, { at: number; board: Promise<CoLoadingBoard> }>();

/** The company's board, read once for all who ask within BOARD_KEPT_MS; a failed read is asked again at once. */
function boardOf(companyId: string, now = Date.now()): Promise<CoLoadingBoard> {
  for (const [id, kept] of boards) if (now - kept.at >= BOARD_KEPT_MS) boards.delete(id);
  const kept = boards.get(companyId);
  if (kept) return kept.board;
  const board = coLoadingSailingService.board(companyId);
  boards.set(companyId, { at: now, board });
  board.catch(() => {
    if (boards.get(companyId)?.board === board) boards.delete(companyId);
  });
  return board;
}

/** For the tests: no board is kept. */
export const forgetBoards = (): void => boards.clear();

// The bell about a box (Council Outlay 19, K5): the sailings with a red mark on the board, for managers and for the
// coordinators of their services. Nobody marks it as read: it goes away when its cause does.
class CoLoadingLookService {
  async forBell(actor: { userID: string; companyID: string; role?: string | null }): Promise<SailingsToLookAt> {
    const none = { count: 0, sailings: [] };
    const services = await coLoadingServiceService.list(actor.companyID, "user");
    const own = canManageServices(actor.role ?? "") ? services : services.filter((s) => s.coordinatorIds.includes(actor.userID));
    if (own.length === 0) return none;
    const board = await boardOf(actor.companyID);
    const { day: today, time } = rightNow();
    const mine = new Set(own.map((s) => s.id));
    const red = [...board.sailings, ...board.onTheWater].flatMap((s) => {
      const marks = mine.has(s.serviceId) ? redMarks(s, today, time) : [];
      return marks.length > 0 ? [{ sailingId: s.id, serviceId: s.serviceId, sailing: [s.vessel, s.voyage].filter(Boolean).join(" "), service: s.serviceLabel, marks }] : [];
    });
    return { count: red.length, sailings: red.slice(0, NAMED_IN_BELL) };
  }
}

export const coLoadingLookService = new CoLoadingLookService();
