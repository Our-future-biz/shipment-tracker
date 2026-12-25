import { atdEditWarning } from "@/lib/atdWarning";
import { apiErrorMessage, isAPIError } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { changedMeanwhile, shown, type ChangedValue } from "@/lib/changedMeanwhile";
import { COLUMN_MAP, dateTimeUpdate, joinDateTime } from "@/lib/columnConfig";
import { formatDate } from "@/lib/date";
import { loadTypeLabel } from "@/lib/enums";
import { masterJobModeOf } from "./masterJobWords";
import { kgFromTons, tonsFromKg } from "./mblWeight";

// One field of a master job typed on MBL Details, as it is saved: what is written, the values the person saw (a
// colleague's newer value is never written over) and what is said when it is not taken.

type MasterJob = interfaces.MasterJobItem;

export interface FieldSave {
  /** The field's name on the screen. */
  label: string;
  /** The value as it was typed or picked. */
  typed: string;
  /** What is written, by the server's fields. */
  data: Partial<MasterJob>;
  /** What the person saw in those fields when they opened the field. */
  expected?: Record<string, string>;
}

const WEIGHT = "totalWeightKg";
const text = (value: unknown): string => (value == null ? "" : String(value));

/** The field as MBL Details shows it: a cut-off with its time, the weight in kg. */
export function screenValue(mj: MasterJob, fieldKey: string): string {
  const row = mj as unknown as Record<string, unknown>;
  if (fieldKey === WEIGHT) return kgFromTons(mj.totalWeightTons);
  const col = COLUMN_MAP.get(fieldKey);
  return col?.timeField ? joinDateTime(text(row[col.apiField ?? col.key]), text(row[col.timeField])) : text(row[fieldKey]);
}

const written = (fieldKey: string, value: string): Record<string, string> => {
  if (fieldKey === WEIGHT) return { totalWeightTons: tonsFromKg(value) ?? value };
  const col = COLUMN_MAP.get(fieldKey);
  return col ? dateTimeUpdate(col, value) : { [fieldKey]: value };
};

/** `saw`: the value the field was opened on. A cut-off is held to its day and its time: both are written. */
export function fieldSave(mj: MasterJob, fieldKey: string, value: string, saw: string | undefined, label: string): FieldSave {
  const data = written(fieldKey, value);
  if (saw === undefined) return { label, typed: value, data };
  // Still what the screen shows: the values as they are stored, where the screen words them otherwise (tons).
  const row = mj as unknown as Record<string, unknown>;
  const expected = saw === screenValue(mj, fieldKey) ? Object.fromEntries(Object.keys(data).map((k) => [k, text(row[k])])) : written(fieldKey, saw);
  return { label, typed: value, data, expected };
}

/** The company a party field was opened on. */
export type PartySaw = { name: string; customerId?: string | null };

/** A party (Shipper, Consignee): held to the company it was linked to, or to its name while it was linked to none. */
export function partySave(
  field: "shipper" | "consignee",
  party: { name: string; customerId: string | null },
  saw: PartySaw,
  label: string,
): FieldSave {
  const idField = `${field}Id` as const;
  return {
    label,
    typed: party.name,
    data: { [field]: party.name, [idField]: party.customerId },
    expected: saw.customerId ? { [idField]: saw.customerId } : { [idField]: "", [field]: saw.name },
  };
}

/** The colleague's values a refusal names, to be shown at once; a company's id alone gives no name, which is read again. */
export const colleaguesValues = (changed: readonly ChangedValue[]): Partial<MasterJob> =>
  Object.fromEntries(changed.filter((c) => !/Id$/.test(c.field)).map((c) => [c.field, c.now]));

/** Why the field was not saved: what a colleague made of it meanwhile, as the screen shows it, or the server's own sentence. */
export function notSaved(err: unknown, save: FieldSave, mj: MasterJob, fieldKey: string): string {
  const changed = changedMeanwhile(err);
  if (changed.length === 0) return `Saving the master job failed: ${apiErrorMessage(err)}`;
  // Chosen once and locked: there is nothing to enter again. In the words of its freight mode, as its row shows it.
  const chosen = changed.find((c) => c.field === "loadType")?.now;
  if (fieldKey === "loadType" && chosen) {
    const words = (loadType: string) => shown(loadTypeLabel(loadType, masterJobModeOf(mj)));
    return `Someone else chose the Load Type meanwhile: it is ${words(chosen)} and can't be changed any more. Your ${save.label} (${words(save.typed)}) was not saved.`;
  }
  const now = changed.some((c) => /Id$/.test(c.field)) ? "another one" : shown(screenValue({ ...mj, ...colleaguesValues(changed) }, fieldKey));
  return `Someone else changed this master job meanwhile: ${save.label} is now ${now}. Your ${save.label} (${shown(save.typed)}) was not saved. If it is still right, enter it again.`;
}

/** The other master job that has the Master B/L typed here, when that is what the save asks about. */
export function duplicateMasterBol(err: unknown): { id: string; mczNumber: string } | null {
  if (!isAPIError(err)) return null;
  const other = (err.details as { duplicateMasterBol?: { id: string; mczNumber: string } } | undefined)?.duplicateMasterBol;
  return other?.mczNumber ? other : null;
}

/** The fields of a failed save as they were, but only those that still show it: a later save's value stays. */
export function undone(now: MasterJob, before: MasterJob, data: Partial<MasterJob>): Partial<MasterJob> {
  const fields = (Object.keys(data) as (keyof MasterJob)[]).filter((k) => now[k] === data[k]);
  return Object.fromEntries(fields.map((k) => [k, before[k]])) as Partial<MasterJob>;
}

/** What looks wrong about a day just saved ("" for nothing); it is saved all the same. */
export function dayWarning(mj: MasterJob, fieldKey: string, value: string): string {
  const atd = atdEditWarning(fieldKey, value, mj);
  if (atd) return atd;
  if (fieldKey !== "estimatedDeparture" && fieldKey !== "estimatedArrival") return "";
  const etd = fieldKey === "estimatedDeparture" ? value : mj.estimatedDeparture;
  const eta = fieldKey === "estimatedArrival" ? value : mj.estimatedArrival;
  return etd && eta && eta < etd ? `ETA Estimated (${formatDate(eta)}) is before ETD Estimated (${formatDate(etd)}). Check the dates.` : "";
}

/**
 * The date the original B/L (or its telex release) is in hand for the whole master job: once every shipment on it
 * that is not cancelled has one. "" until then; the master job has no such date of its own.
 */
export function originalsInHand(houses: readonly { cancelled: boolean; originalsReceivedDate?: string | null; telexReleaseReceivedDate?: string | null }[]): string {
  const days = houses.filter((h) => !h.cancelled).map((h) => h.originalsReceivedDate || h.telexReleaseReceivedDate || "");
  return days.length > 0 && days.every(Boolean) ? days.sort().at(-1)! : "";
}
