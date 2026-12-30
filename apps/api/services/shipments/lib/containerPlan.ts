import { isRealYmd } from "../../../lib/businessDate";
import { isUuid } from "../../../lib/uuid";
import type { PlannedContainer, PlannedContainerInput } from "../interfaces/interfaces";
import { MASTER_JOB_EVENTS, type MasterJobChange } from "./masterJobHistory";
import { czDay } from "./trackingEvents";

// The plan of a master job's containers before they have a number (Council Outlay 17, E5). Pure.

export const MAX_PLANNED_CONTAINERS = 200;
/** No container weighs more, full. */
const MAX_KG = 100_000;

const DAYS = [
  { key: "emptyPickup", label: "Pick-up of the empty" },
  { key: "loadingDay", label: "Loading day" },
  { key: "gateIn", label: "Gate-in" },
] as const;

/** What is wrong with the rows sent, in words; null when they can be kept. */
export function planProblem(rows: readonly PlannedContainerInput[]): string | null {
  if (rows.length > MAX_PLANNED_CONTAINERS) return `A master job can have at most ${MAX_PLANNED_CONTAINERS} containers in its plan`;
  const ids = rows.flatMap((r) => (r.id ? [r.id] : []));
  if (new Set(ids).size !== ids.length || ids.some((id) => !isUuid(id))) return "The plan names a container twice, or one that is not in it";
  for (const [i, row] of rows.entries()) {
    const name = `Container ${i + 1}`;
    if (row.type.trim().length > 40) return `${name}: the container type is too long`;
    const day = DAYS.find(({ key }) => row[key] !== null && !isRealYmd(row[key]!));
    if (day) return `${name}: ${day.label} must be a day YYYY-MM-DD`;
    for (const [label, kg] of [["Tare", row.tareKg], ["VGM", row.vgmKg]] as const) {
      if (kg !== null && (!Number.isInteger(kg) || kg < 1 || kg > MAX_KG)) return `${name}: ${label} must be whole kg, 1 to ${MAX_KG}`;
    }
    // The VGM is the container with its cargo: not more than the empty one is a mix-up of the two.
    if (row.tareKg !== null && row.vgmKg !== null && row.vgmKg <= row.tareKg) return `${name}: the VGM (${row.vgmKg} kg) must be more than the tare (${row.tareKg} kg)`;
  }
  return null;
}

const shown = ({ id, type, containerNumber, shipmentIds, emptyPickup, loadingDay, gateIn, tareKg, vgmKg }: PlannedContainer) =>
  JSON.stringify([id, type, containerNumber, [...shipmentIds].sort(), emptyPickup, loadingDay, gateIn, tareKg, vgmKg]);

/** Whether two plans are the same, row by row. */
export const samePlan = (a: readonly PlannedContainer[], b: readonly PlannedContainer[]): boolean => a.length === b.length && a.every((row, i) => shown(row) === shown(b[i]!));

/** A planned container in words, for the history. */
function words(row: PlannedContainer, jobNumbers: ReadonlyMap<string, string>): string {
  const days = DAYS.flatMap(({ key, label }) => (row[key] ? [`${label.toLowerCase()} ${czDay(row[key]!)}`] : []));
  return [row.type || "no type", ...days, row.tareKg !== null && `tare ${row.tareKg} kg`, row.vgmKg !== null && `VGM ${row.vgmKg} kg`, row.shipmentIds.map((id) => jobNumbers.get(id) ?? "a shipment").sort().join(", ")]
    .filter(Boolean)
    .join(" · ");
}

/** A history line for each container planned, taken out of the plan or changed, named by its number or its place. */
export function planChanges(before: readonly PlannedContainer[], after: readonly PlannedContainer[], jobNumbers: ReadonlyMap<string, string>): MasterJobChange[] {
  const line = (row: PlannedContainer, place: number, was: PlannedContainer | null, now: PlannedContainer | null): MasterJobChange => ({
    field: MASTER_JOB_EVENTS.containerPlan,
    subject: row.containerNumber || `no. ${place + 1}`,
    oldValue: was && words(was, jobNumbers),
    newValue: now && words(now, jobNumbers),
  });
  const had = new Map(before.map((row) => [row.id, row]));
  const kept = new Set(after.map((row) => row.id));
  return [
    ...after.flatMap((row, i) => {
      const was = had.get(row.id) ?? null;
      return was && words(was, jobNumbers) === words(row, jobNumbers) ? [] : [line(row, i, was, row)];
    }),
    ...before.flatMap((row, i) => (kept.has(row.id) ? [] : [line(row, i, row, null)])),
  ];
}
