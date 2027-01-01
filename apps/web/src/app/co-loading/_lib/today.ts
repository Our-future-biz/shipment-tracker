// The morning view of Co-Loading (Council Outlay 19, step 3): the six counts of the Today strip (K4) and what each of them,
// and the board's own filters (K8), leave on the board. Pure, so it is tested without React.

import type { interfaces } from "@/lib/api/client";
import { sailingAttention, serviceAttention, sailingsAhead, waterAttention, type AttentionFlag } from "./attention";
import { cutoffState, slippedBeforeWords, stageBehind } from "./sailings";

type Board = interfaces.CoLoadingBoard;
type Sailing = interfaces.CoLoadingBoardSailing;
type Service = interfaces.CoLoadingBoardService;

/** What the board can be narrowed to, as the address keeps it (?show=). The first six are the Today strip's. */
export const BOARD_SHOWS = ["cutoff", "late", "over", "agent", "told", "waiting", "look", "red", "week"] as const;
export type BoardShow = (typeof BOARD_SHOWS)[number];
export const boardShowOf = (asked: string | null): BoardShow | null => BOARD_SHOWS.find((s) => s === asked) ?? null;

export type BoardDirection = "import" | "export";
export const boardDirectionOf = (asked: string | null): BoardDirection | null => (asked === "import" || asked === "export" ? asked : null);

/** The board's own filters beside the strip's counts. */
export const BOARD_FILTERS: readonly { key: BoardShow; label: string; title: string }[] = [
  { key: "look", label: "Needs a look", title: "Every sailing and service with a mark" },
  { key: "red", label: "Red marks", title: "What rings the bell: date passed and still open, over the limit, a screening match, things to put right by hand, short-shipped cargo on a sailing that has left, and a cut-off passed with cargo missing" },
  { key: "week", label: "Cut-off this week", title: "Sailings still to leave whose cut-off is in this week, Monday to Sunday" },
];

/** The services a person coordinates. */
export const coordinatedBy = <S extends { coordinatorIds?: readonly string[] }>(services: readonly S[], userId: string | undefined): S[] => services.filter((s) => !!userId && (s.coordinatorIds ?? []).includes(userId));

/** The board of some services only: of one direction, of the ones a person coordinates (`mineOf`, their user id), or both. */
export function scopedBoard(board: Board, scope: { direction?: BoardDirection | null; mineOf?: string | null }): Board {
  if (!scope.direction && !scope.mineOf) return board;
  const services = (scope.mineOf ? coordinatedBy(board.services, scope.mineOf) : board.services).filter((s) => !scope.direction || s.direction === scope.direction);
  const ids = new Set(services.map((s) => s.id));
  const own = <T extends { serviceId: string }>(list: readonly T[]) => list.filter((x) => ids.has(x.serviceId));
  return { ...board, services, sailings: own(board.sailings), onTheWater: own(board.onTheWater), ...(board.slippedBefore ? { slippedBefore: own(board.slippedBefore) } : {}), ...(board.cancelledToTell ? { cancelledToTell: own(board.cancelledToTell) } : {}) };
}

const isOver = (s: Sailing) => [s.fill?.volume, s.fill?.weight].some((m) => m?.state === "over" || m?.state === "beyond");
const sum = (list: readonly number[]) => list.reduce((a, b) => a + b, 0);

/** The shipments on no sailing yet. Two services of one lane count the same ones: those are counted once. */
export function waitingOnce(services: readonly Service[]): number {
  const counted = new Set<string>();
  return sum(
    services.map((s) => {
      if (s.sameLaneAs && counted.has(s.sameLaneAs)) return 0;
      counted.add(s.name);
      return s.waiting;
    }),
  );
}

export interface TodayCount {
  key: BoardShow;
  label: string;
  /** null while it is not known. */
  n: number | null;
  tone: "red" | "amber" | "slate";
  hint: string;
}

/** The customers not told, with those of the cancelled sailings; null while none of it is known. */
const toldOf = (n: number | null, cancelled: number): number | null => (n === null && cancelled === 0 ? null : (n ?? 0) + cancelled);

/** The Today strip: six counts of the board, each of which opens the board with only those. `today` is YYYY-MM-DD. */
export function todayCounts(board: Board, today: string): TodayCount[] {
  const both = [...board.sailings, ...board.onTheWater];
  const cancelled = sum((board.cancelledToTell ?? []).map((s) => s.notTold ?? 0));
  const known = <T,>(list: readonly T[], of: (x: T) => number | undefined): number | null => (list.length > 0 && list.every((x) => of(x) === undefined) ? null : sum(list.map((x) => of(x) ?? 0)));
  return [
    { key: "cutoff", label: "Cut-off within 3 days", n: board.sailings.filter((s) => cutoffState(s.cutoffDate, today, s.cutoffTime) === "near").length, tone: "amber", hint: "Sailings whose cut-off is today or in the next 3 days" },
    {
      key: "late",
      label: "Date passed, still open",
      n: board.sailings.filter((s) => stageBehind(s, today)).length + sum((board.slippedBefore ?? []).map((s) => s.sailings)),
      tone: "red",
      hint: "Sailings whose departure date - without one, their cut-off - has passed while they still say Open or Closed for cargo",
    },
    { key: "over", label: "Boxes over the limit", n: board.sailings.filter(isOver).length, tone: "red", hint: "Sailings still to leave with more volume or weight than the box takes" },
    { key: "agent", label: "Agent waiting for us", n: known(board.services, (s) => s.agentWaiting), tone: "amber", hint: "What handling agents wait for: bookings, proposed boxes, changes, charges and files to answer" },
    { key: "told", label: "Customers not told", n: toldOf(known(both, (s) => s.notTold), cancelled), tone: "amber", hint: "Shipments rolled to another sailing, left behind, off a cancelled one, with new dates, or sailed, whose customer nobody has told yet" },
    { key: "waiting", label: "With no sailing", n: waitingOnce(board.services), tone: "slate", hint: "Shipments of the services that are on no sailing yet" },
  ];
}

/** Monday to Sunday of the week of a day, both YYYY-MM-DD. */
export function weekOf(day: string): { from: string; to: string } {
  const at = Date.parse(`${day}T00:00:00Z`);
  const monday = at - ((new Date(at).getUTCDay() + 6) % 7) * 86_400_000;
  const ymd = (t: number) => new Date(t).toISOString().slice(0, 10);
  return { from: ymd(monday), to: ymd(monday + 6 * 86_400_000) };
}

/** A service in the board's first list: its marks, and how many of its sailings slipped longer ago than the board lists. */
export type BoardServiceRow = Service & { flags: AttentionFlag[]; older: string };
export type BoardSailingRow = Sailing & { flags: AttentionFlag[] };

/** The cancelled sailings the board names under `show` (Council Outlay 19, K14): with everything and under what needs a look, those with customers to tell under that count, and those with something to put right by hand under the red marks, as the bell counts them. */
export const cancelledShown = (board: Pick<Board, "cancelledToTell">, show: BoardShow | null): interfaces.CancelledSailing[] =>
  show === null || show === "look"
    ? (board.cancelledToTell ?? [])
    : show === "told"
      ? (board.cancelledToTell ?? []).filter((s) => (s.notTold ?? 0) > 0)
      : show === "red"
        ? (board.cancelledToTell ?? []).filter((s) => (s.toPutRight ?? 0) > 0)
        : [];

/** What is still to do on a cancelled sailing: "3 customers to tell · 1 to put right by hand". */
export const cancelledToDo = (s: Pick<interfaces.CancelledSailing, "notTold" | "toPutRight">): string =>
  [(s.notTold ?? 0) > 0 && (s.notTold === 1 ? "1 customer to tell" : `${s.notTold} customers to tell`), (s.toPutRight ?? 0) > 0 && `${s.toPutRight} to put right by hand`].filter(Boolean).join(" · ");

/**
 * What the board shows: all of it, or with `show` only what it asks for - each list then holds just its own matches.
 * `costsSet`: whether a sailing's box costs are set, for managers; undefined for everyone else.
 */
export function boardRows(board: Board, show: BoardShow | null, today: string, costsSet: (sailingId: string) => boolean | undefined): { services: BoardServiceRow[]; sailings: BoardSailingRow[]; onTheWater: BoardSailingRow[] } {
  const slipped = new Map((board.slippedBefore ?? []).map((s) => [s.serviceId, s.sailings]));
  // A late sailing stays in the table, marked, but it is none to put the waiting shipments on.
  const ahead = sailingsAhead(board.sailings, today);
  const services = board.services.map((s) => ({ ...s, flags: serviceAttention(s, ahead.filter((x) => x.serviceId === s.id).length), older: slippedBeforeWords(slipped.get(s.id) ?? 0) }));
  const sailings = board.sailings.map((s) => ({ ...s, flags: sailingAttention(s, today, costsSet(s.id)) }));
  const onTheWater = board.onTheWater.map((s) => ({ ...s, flags: waterAttention(s, today) }));
  const marked = (s: { flags: AttentionFlag[] }) => s.flags.length > 0;
  const red = (s: { flags: AttentionFlag[] }) => s.flags.some((f) => f.tone === "red");
  const week = weekOf(today);
  switch (show) {
    case null:
      return { services: services.filter((s) => marked(s) || !!s.sameLaneAs || !!s.older), sailings, onTheWater };
    case "look":
      return { services: services.filter((s) => marked(s) || !!s.sameLaneAs || !!s.older), sailings: sailings.filter(marked), onTheWater: onTheWater.filter(marked) };
    case "red":
      return { services: [], sailings: sailings.filter(red), onTheWater: onTheWater.filter(red) };
    case "week":
      return { services: [], sailings: sailings.filter((s) => s.cutoffDate !== null && s.cutoffDate >= week.from && s.cutoffDate <= week.to), onTheWater: [] };
    case "cutoff":
      return { services: [], sailings: sailings.filter((s) => cutoffState(s.cutoffDate, today, s.cutoffTime) === "near"), onTheWater: [] };
    case "late":
      return { services: services.filter((s) => !!s.older), sailings: sailings.filter((s) => stageBehind(s, today)), onTheWater: [] };
    case "over":
      return { services: [], sailings: sailings.filter(isOver), onTheWater: [] };
    case "agent":
      return { services: services.filter((s) => (s.agentWaiting ?? 0) > 0), sailings: sailings.filter((s) => (s.fill?.waiting ?? 0) > 0), onTheWater: [] };
    case "told":
      return { services: [], sailings: sailings.filter((s) => (s.notTold ?? 0) > 0), onTheWater: onTheWater.filter((s) => (s.notTold ?? 0) > 0) };
    case "waiting":
      return { services: services.filter((s) => s.waiting > 0), sailings: [], onTheWater: [] };
  }
}
