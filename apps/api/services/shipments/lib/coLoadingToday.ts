// The morning view of Co-Loading (Council Outlay 19, step 3): which cargo is not in the hub as the cut-off comes (K6), how
// far a sailing's checklist is (K11), and the red marks that ring the bell (K5). Pure, so it is tested without the database.

import { addDays } from "../../../lib/businessDate";
import type { CoLoadingBoardSailing } from "../interfaces/interfaces";
import { type LoadState, loadStateOf, notMarked } from "./coLoadingLoadState";
import { checklistOf } from "./coLoadingLog";
import { cutoffPassed, SAILING_STAGE_LABEL, sailingLate, stageHasLeft } from "./coLoadingSailing";

/** The days before a cut-off from which it is near: the web's own (co-loading/_lib/sailings CUTOFF_NEAR_DAYS). */
export const CUTOFF_NEAR_DAYS = 3;

/** A sailing whose cargo is to be in the hub by now: still to leave, its cut-off near or passed. */
export const hubDue = (s: { stage: string; cutoffDate: string | null }, today: string): boolean =>
  !stageHasLeft(s.stage) && s.cutoffDate !== null && s.cutoffDate <= addDays(today, CUTOFF_NEAR_DAYS);

/** What our warehouse says of cargo that came in: a short one came too, with fewer colli; a released one went out into its box. */
const CAME_IN = new Set(["received", "ready", "short", "released"]);
export const cameIn = (warehouseState: string | null | undefined): boolean => CAME_IN.has(warehouseState ?? "");
/** The state the In hub mark goes by: cargo of which a part is still to come (two deliveries) is not all in, so only expected. */
export const hubState = (w: { state: string; partExpected?: boolean } | undefined): string | undefined => (w?.partExpected ? "expected" : w?.state);

interface HubRow {
  shipmentId: string;
  /** False for a cancelled shipment. */
  counted: boolean;
  loadState?: string | null;
}

/** Counted cargo nobody has said loaded or left behind: what our warehouse is asked about. */
export const toComeIn = (r: Omit<HubRow, "shipmentId">): boolean => r.counted && notMarked(r.loadState);

/**
 * Where cargo of an export box stands before it is loaded (Council Outlay 19, W3): as our warehouse has it, where it has a
 * record of it - In hub once it came in, Booked until then, whatever was marked by hand. Without a record (`warehouse`
 * undefined), and once it is Loaded or Short-shipped, the mark a person gave stands. Worked out when read, never stored.
 */
export function hubMark(loadState: string | null | undefined, warehouse: string | undefined): { loadState: LoadState; fromWarehouse: boolean } {
  const marked = loadStateOf(loadState);
  return warehouse === undefined || !notMarked(marked) ? { loadState: marked, fromWarehouse: false } : { loadState: cameIn(warehouse) ? "in_hub" : "booked", fromWarehouse: true };
}

/**
 * Of the cargo that is to go in the box, how much is not in the hub: not received in our own warehouse where that has a record of
 * it (`warehouse`: its states by shipment; read for an export box only), else not marked In hub or Loaded, by us or the agent. Short-shipped cargo is not waited for.
 */
export function missingInHub(rows: readonly HubRow[], warehouse: ReadonlyMap<string, string>): { missing: number; of: number } {
  const due = rows.filter((r) => r.counted && loadStateOf(r.loadState) !== "short_shipped");
  return { missing: due.filter((r) => hubMark(r.loadState, warehouse.get(r.shipmentId)).loadState === "booked").length, of: due.length };
}

/** How far a sailing's checklist is: the list's own steps ticked, of all of them. A tick of a step no longer on the list is not counted. */
export function checklistProgress(steps: readonly string[], ticks: Parameters<typeof checklistOf>[1]): { done: number; of: number } {
  const onList = checklistOf(steps, ticks).filter((i) => !i.offList);
  return { done: onList.filter((i) => i.doneAt !== null).length, of: onList.length };
}

const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;

/**
 * The red marks of a sailing on the board, in short: what rings the bell. The same ones the board shows red (the web's
 * co-loading/_lib/attention, which a test there holds beside this); amber ones do not ring. `time`: the time now, "HH:MM", for a cut-off with an hour.
 */
export function redMarks(s: Pick<CoLoadingBoardSailing, "stage" | "departureDate" | "cutoffDate" | "screening" | "toPutRight" | "shortShipped" | "fill" | "inHub"> & { cutoffTime?: string }, today: string, time = ""): string[] {
  const marks: string[] = [];
  const left = stageHasLeft(s.stage);
  const late = sailingLate(s, today);
  if (late) marks.push(`${s.departureDate ? "Departure date" : "Cut-off"} passed, still ${SAILING_STAGE_LABEL[s.stage].toLowerCase()}`);
  if ((s.screening?.hits ?? 0) > 0) marks.push(`${many(s.screening!.hits, "party", "parties")} matched in screening`);
  if ((s.toPutRight ?? 0) > 0) marks.push(`${s.toPutRight} to put right by hand`);
  if (left) {
    if ((s.shortShipped ?? 0) > 0) marks.push(`${many(s.shortShipped!, "short-shipped shipment", "short-shipped shipments")} still on it`);
    return marks;
  }
  if ([s.fill?.volume, s.fill?.weight].some((m) => m?.state === "over" || m?.state === "beyond")) marks.push("Over the limit");
  if (cutoffPassed(s, { day: today, time }) && (s.inHub?.missing ?? 0) > 0) marks.push(`Cut-off passed, ${s.inHub!.missing} of ${s.inHub!.of} not in the hub`);
  return marks;
}
