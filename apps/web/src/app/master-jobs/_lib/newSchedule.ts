import type { controllers, interfaces } from "@/lib/api/client";
import type { MasterJobItem } from "@/hooks/useMasterJobs";
import { isAirFreight } from "@/lib/chargeBasis";
import { formatDate } from "@/lib/date";
import { sailingWeek } from "@/lib/sailingWords";

// The "New schedule" window of a master job (Council Outlay 17, B5): what it holds, what changed, and what of it goes to
// the other master jobs on the same vessel. Pure.

export type ScheduleKey = keyof controllers.MasterJobScheduleInput;
export type Schedule = Record<ScheduleKey, string>;
export type MasterJobOnVessel = interfaces.MasterJobOnVessel;

export const PLANNED_ROWS = ["estimatedDeparture", "estimatedArrival", "etaWarehouse"] as const satisfies readonly ScheduleKey[];
/** Each closing with the hour kept beside it. */
export const CLOSING_ROWS = [
  { day: "closingDate", time: "closingTime" },
  { day: "vgmClosing", time: "vgmClosingTime" },
  { day: "siClosing", time: "siClosingTime" },
  { day: "amsDeadline", time: "amsDeadlineTime" },
  { day: "isfDeadline", time: "isfDeadlineTime" },
] as const satisfies readonly { day: ScheduleKey; time: ScheduleKey }[];

const KEYS: readonly ScheduleKey[] = ["vessel", "voyage", ...PLANNED_ROWS, ...CLOSING_ROWS.flatMap((r) => [r.day, r.time])];
/** What an air master job has no use for; one it has a value of still shows. */
const SEA_ONLY: ReadonlySet<ScheduleKey> = new Set(["voyage", "vgmClosing", "siClosing", "amsDeadline", "isfDeadline"]);

export const scheduleOf = (mj: MasterJobItem): Schedule => Object.fromEntries(KEYS.map((key) => [key, mj[key] ?? ""])) as Schedule;

export const showsRow = (key: ScheduleKey, freightMode: string, now: Schedule): boolean => !isAirFreight(freightMode) || !SEA_ONLY.has(key) || !!now[key];

/** What of `next` differs from `from`. A day that moves takes its hour along, also one left as it was: the server drops the hour of a day sent alone. */
export const scheduleChanges = (from: Record<string, string>, next: Partial<Schedule>): Partial<Schedule> => {
  const changes: Partial<Schedule> = Object.fromEntries(KEYS.flatMap((key) => (next[key] !== undefined && next[key]!.trim() !== (from[key] ?? "") ? [[key, next[key]!.trim()]] : [])));
  for (const { day, time } of CLOSING_ROWS) {
    const hour = next[time]?.trim() ?? from[time];
    if (changes[day] && changes[time] === undefined && hour) changes[time] = hour;
  }
  return changes;
};

/** The values a save is held to: of the fields it sends, as they were shown. */
export const expectedOf = (shown: Record<string, string>, fields: Partial<Schedule>): Record<string, string> => Object.fromEntries(Object.keys(fields).map((key) => [key, shown[key] ?? ""]));

/** An hour with no day beside it: which row, or null. */
export const hourWithoutDay = (form: Schedule): (typeof CLOSING_ROWS)[number]["day"] | null => CLOSING_ROWS.find((r) => form[r.time] && !form[r.day])?.day ?? null;

/** The ship changed, so most likely it was rolled; not when it had none yet, or only the week it sails (WEEK 44). */
export const looksRolled = (from: Schedule, changes: Partial<Schedule>): boolean =>
  !!from.vessel.trim() && !sailingWeek(from.vessel) && (changes.vessel !== undefined || (changes.voyage !== undefined && !!from.voyage));

const LOAD_PORT: readonly ScheduleKey[] = ["estimatedDeparture", ...CLOSING_ROWS.flatMap((r) => [r.day, r.time])];

/**
 * What of the changes holds for another master job on the vessel: the ship always, the departure and the closings when it
 * loads in the same port, the arrival when it is discharged in the same one. Never the warehouse's date. Only what it does not have yet.
 */
export function changesFor(other: MasterJobOnVessel, mj: { pol: string; pod: string }, changes: Partial<Schedule>): Partial<Schedule> {
  const samePort = (a: string, b: string) => !!a.trim() && a.trim().toLowerCase() === b.trim().toLowerCase();
  const holds = (key: ScheduleKey) =>
    key === "vessel" || key === "voyage" || (LOAD_PORT.includes(key) && samePort(other.pol, mj.pol)) || (key === "estimatedArrival" && samePort(other.pod, mj.pod));
  return scheduleChanges(other.schedule, Object.fromEntries(Object.entries(changes).filter(([key]) => holds(key as ScheduleKey))));
}

/** "ETD 02.01.2027 → 09.01.2027 · Vessel A → B": what changes, each once; a closing with its hour. */
export function changesWords(from: Record<string, string>, changes: Partial<Schedule>, labelOf: (key: ScheduleKey) => string): string {
  const has = (key: ScheduleKey) => changes[key] !== undefined;
  const now = (key: ScheduleKey) => changes[key] ?? from[key] ?? "";
  const plain = (["vessel", "voyage"] as const).filter(has).map((key) => `${labelOf(key)} ${from[key] || "none"} → ${now(key) || "none"}`);
  const days = PLANNED_ROWS.filter(has).map((key) => `${labelOf(key)} ${formatDate(from[key]) || "none"} → ${formatDate(now(key)) || "none"}`);
  const at = (day: string | undefined, time: string | undefined) => (day ? [formatDate(day), time].filter(Boolean).join(" ") : "none");
  const closings = CLOSING_ROWS.filter((r) => has(r.day) || has(r.time)).map((r) => `${labelOf(r.day)} ${at(from[r.day], from[r.time])} → ${at(now(r.day), now(r.time))}`);
  return [...plain, ...days, ...closings].join(" · ");
}
