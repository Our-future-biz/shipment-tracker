// Co-Loading settings as its dialog holds them (Fault 6 and 7 of the system-31 test run): four parts, each
// with its own Save, in one window. Pure, so it is tested without React.

import type { interfaces } from "@/lib/api/client";
import { formatDate } from "@/lib/date";
import { followStored, type Edited } from "./meanwhile";
import { checklistTexts } from "./sailingLog";

export const START_PCT = 85;

export interface SettingsForm {
  /** The planning share, in percent; null while its field is empty. */
  pct: number | null;
  /** The day the waiting lists count from; "" for none. */
  from: string;
  /** The checklists, one step per line. */
  import: string;
  export: string;
}
export type SettingsPart = keyof SettingsForm;

/** The stored settings as the dialog shows them; the starting figure before they are read. */
export const settingsForm = (s: interfaces.CoLoadingSettings | null | undefined): SettingsForm => ({ pct: s?.planningVolumePct ?? START_PCT, from: s?.waitingFrom ?? "", ...checklistTexts(s) });

const PART_WORDS: Record<SettingsPart, string> = { pct: "the planning share", from: "the day the waiting lists count from", import: "the import checklist", export: "the export checklist" };
const trimmed = (v: string | number | null) => (typeof v === "string" ? v.trim() : v);

/** A part typed in and not saved; blank lines around a checklist are no change. */
export const partUnsaved = (e: Edited<SettingsForm>, part: SettingsPart): boolean => trimmed(e.form[part]) !== trimmed(e.shown[part]);

/** The parts not saved yet, in words: "the import checklist"; "" when all are. */
export const unsavedWords = (e: Edited<SettingsForm>): string =>
  (Object.keys(PART_WORDS) as SettingsPart[])
    .filter((part) => partUnsaved(e, part))
    .map((part) => PART_WORDS[part])
    .join(", ");

/** The dialog once one part is saved: that part as the server keeps it, the others as stored now - but one being typed in stays. */
export function afterPartSave(e: Edited<SettingsForm>, part: SettingsPart, saved: interfaces.CoLoadingSettings): Edited<SettingsForm> {
  const now = settingsForm(saved);
  return followStored({ form: { ...e.form, [part]: now[part] }, shown: { ...e.shown, [part]: now[part] } }, now);
}

/** A part a colleague changed meanwhile, as it is now: "the planning share is now 80%". */
export function partNowWords(now: SettingsForm, part: SettingsPart): string {
  const value = part === "pct" ? `${now.pct}%` : part === "from" ? (now.from ? formatDate(now.from) : "not set") : now[part].split("\n").join(", ");
  return `${PART_WORDS[part]} is now ${value}`;
}
