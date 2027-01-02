import dayjs from "dayjs";
import type { Tone } from "@/components/Badge";
import type { MasterJobItem } from "@/hooks/useMasterJobs";
import { masterJobModeOf } from "./masterJobWords";

// Where a master job stands, in words, and which of them the list shows. The state itself is the server's
// (apps/api shipments lib/masterJobState): worked out from the dates and the shipments, never set by hand.

type Stage = MasterJobItem["state"]["stage"];
type StatedJob = Pick<MasterJobItem, "state" | "freightMode" | "houseFreightMode">;

const STAGE_NAMES: Record<Stage, string> = { booked: "Booked", sailed: "Sailed", arrived: "Arrived", in_warehouse: "In warehouse", delivered: "Delivered", done: "Done" };
/** What the Status column is filtered by. A flight, a train or a truck departs. */
export const STAGE_OPTIONS = ["Booked", "Sailed", "Departed", "Arrived", "In warehouse", "Delivered", "Done"];

export const STAGE_TONES: Record<Stage, Tone> = { booked: "i", sailed: "b", arrived: "a", in_warehouse: "a", delivered: "g", done: "" };

const bySea = (mj: StatedJob) => {
  const mode = masterJobModeOf(mj).toLowerCase();
  return !mode || mode.startsWith("sea");
};

/** "Sailed", "In warehouse 4/6", "Delivered 5/6"; with all of them there, "Delivered". */
export function stageWords(mj: StatedJob): string {
  const { stage, reached, of } = mj.state;
  if (stage === "sailed" && !bySea(mj)) return "Departed";
  return reached > 0 && reached < of ? `${STAGE_NAMES[stage]} ${reached}/${of}` : STAGE_NAMES[stage];
}

const STAGE_ORDER = Object.keys(STAGE_NAMES) as Stage[];
/** The stages in their order; on one stage, the one with more of its shipments there comes later. */
export const compareStages = (a: StatedJob, b: StatedJob): number =>
  STAGE_ORDER.indexOf(a.state.stage) - STAGE_ORDER.indexOf(b.state.stage) || a.state.reached / (a.state.of || 1) - b.state.reached / (b.state.of || 1);

/** How far its progress bar is moved by its shipments, on the bar's own numbers (getStageFromFacts): 0 when they say nothing. */
export function stageFromShipments({ stage, reached, of }: MasterJobItem["state"]): number {
  // All cancelled: nothing was delivered.
  if (of === 0) return 0;
  if (stage === "done" || (stage === "delivered" && reached === of)) return 6;
  return stage === "delivered" ? 5 : stage === "in_warehouse" ? 4 : 0;
}

/** Those shown: the ones not Done unless the address says otherwise (?state=done, ?state=all). */
export const LIST_STATES = [
  { key: "", label: "Active", title: "Every master job that is not Done" },
  { key: "done", label: "Done", title: "Every shipment invoiced, cancelled ones aside" },
  { key: "all", label: "All" },
] as const;

export const showsState = (param: string, { stage }: MasterJobItem["state"]): boolean => param === "all" || (stage === "done") === (param === "done");

/** On its way: it left and has not arrived. */
export const isOnTheWater = (mj: Pick<MasterJobItem, "state">): boolean => mj.state.stage === "sailed";

const samePerson = (a: string, b: string) => !!a.trim() && a.trim().toLowerCase() === b.trim().toLowerCase();
/** The user is its Handled By or its Holiday Cover. */
export const isMine = (mj: Pick<MasterJobItem, "personInCharge" | "holidayCover">, email: string): boolean => samePerson(mj.personInCharge, email) || samePerson(mj.holidayCover, email);

/** This week's days, Monday to Sunday, as the ETA range's address has them. */
export function thisWeek(today: string): string {
  const monday = dayjs(today).subtract((dayjs(today).day() + 6) % 7, "day");
  return `${monday.format("YYYY-MM-DD")},${monday.add(6, "day").format("YYYY-MM-DD")}`;
}

/** The most pressing first: more red marks, then more of any. */
export const compareMarks = (a: Pick<MasterJobItem, "marks">, b: Pick<MasterJobItem, "marks">): number => {
  const red = (m: Pick<MasterJobItem, "marks">) => m.marks.filter((k) => k.tone === "red").length;
  return red(b) - red(a) || b.marks.length - a.marks.length;
};

/** A container number typed with its dash or spaces is found as it is kept, without them. */
export function holdsContainer(numbers: readonly string[], typed: string): boolean {
  const compact = (text: string) => text.replace(/[\s-]/g, "").toUpperCase();
  const asked = compact(typed);
  return asked.length >= 4 && numbers.some((n) => compact(n).includes(asked));
}
