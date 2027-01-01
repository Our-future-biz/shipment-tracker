// Co-Loading settings as its dialog holds them (Fault 6 and 7 of the system-31 test run): five parts, each
// with its own Save, in one window. Pure, so it is tested without React.

import type { interfaces } from "@/lib/api/client";
import { formatDate } from "@/lib/date";
import { followStored, type Edited } from "./meanwhile";
import { dueListWords, dueToSend, type DueTyped } from "./checklistDue";
import { checklistTexts, type ChecklistDirection } from "./sailingLog";

export const START_PCT = 85;
/** How long a clear sanctions screening counts until a manager sets another (Council Outlay 19, C8). */
export const SCREENING_DAYS = 365;

/** What a box is planned to, in cbm, rounded once and in the same order as the server does for Box utilization (api lib/boxUtilization), so both show one figure (CO31-1795). */
export const plannedCbm = (insideCbm: number, pct: number): number => Math.round(insideCbm * (pct / 100) * 10) / 10;

export interface SettingsForm {
  /** The planning share, in percent; null while its field is empty. */
  pct: number | null;
  /** The day the waiting lists count from; "" for none. */
  from: string;
  /** How many days a clear sanctions screening counts for; null while its field is empty. */
  days: number | null;
  /** The checklists, one step per line. */
  import: string;
  export: string;
  /** When those steps are due (Council Outlay 19, K13): saved with their checklist. */
  importDue: DueTyped[];
  exportDue: DueTyped[];
}
export type SettingsPart = Exclude<keyof SettingsForm, "importDue" | "exportDue">;
export const DUE_OF = { import: "importDue", export: "exportDue" } as const satisfies Record<ChecklistDirection, keyof SettingsForm>;
/** The part a field of the form is saved with. */
export const partOf = (key: keyof SettingsForm): SettingsPart => (key === "importDue" ? "import" : key === "exportDue" ? "export" : key);

/** The stored settings as the dialog shows them; the starting figure before they are read. */
export const settingsForm = (s: interfaces.CoLoadingSettings | null | undefined): SettingsForm => ({ pct: s?.planningVolumePct ?? START_PCT, from: s?.waitingFrom ?? "", days: s?.screeningValidDays ?? SCREENING_DAYS, ...checklistTexts(s), importDue: s?.checklistImportDue ?? [], exportDue: s?.checklistExportDue ?? [] });

const PART_WORDS: Record<SettingsPart, string> = { pct: "the planning share", from: "the day the waiting lists count from", days: "how long a clear screening counts", import: "the import checklist", export: "the export checklist" };
const trimmed = (v: string | number | null) => (typeof v === "string" ? v.trim() : v);

/** A part typed in and not saved; blank lines around a checklist are no change. */
export const partUnsaved = (e: Edited<SettingsForm>, part: SettingsPart): boolean => trimmed(e.form[part]) !== trimmed(e.shown[part]) || ((part === "import" || part === "export") && dueText(e.form, part) !== dueText(e.shown, part));
const dueText = (form: SettingsForm, direction: ChecklistDirection): string => JSON.stringify(dueToSend(checklistSteps(form[direction]), form[DUE_OF[direction]]));

/** The parts not saved yet, in words: "the import checklist"; "" when all are. */
export const unsavedWords = (e: Edited<SettingsForm>): string =>
  (Object.keys(PART_WORDS) as SettingsPart[])
    .filter((part) => partUnsaved(e, part))
    .map((part) => PART_WORDS[part])
    .join(", ");

export const CHECKLIST_MAX = 15;
export const CHECK_STEP_MAX = 60;

/** The steps typed in a checklist's box, one per line: an empty line is none. */
export const checklistSteps = (text: string): string[] =>
  text
    .split("\n")
    .map((s) => s.trim().replace(/\s+/g, " "))
    .filter(Boolean);

/**
 * Why these steps are too many or too long to save, in the server's words (api lib/coLoadingLog cleanChecklist), or
 * null. Judged here too: a far longer list is refused by the server before it gets to those words.
 */
export function checklistProblem(steps: readonly string[]): string | null {
  if (steps.length > CHECKLIST_MAX) return `A checklist takes at most ${CHECKLIST_MAX} steps.`;
  const long = steps.find((s) => s.length > CHECK_STEP_MAX);
  return long ? `Keep each step to ${CHECK_STEP_MAX} characters: "${long.slice(0, 30)}…" is longer.` : null;
}

/** The dialog once one part is saved: that part as the server keeps it, the others as stored now - but one being typed in stays. */
export function afterPartSave(e: Edited<SettingsForm>, part: SettingsPart, saved: interfaces.CoLoadingSettings): Edited<SettingsForm> {
  const now = settingsForm(saved);
  const taken = part === "import" || part === "export" ? { [part]: now[part], [DUE_OF[part]]: now[DUE_OF[part]] } : { [part]: now[part] };
  return followStored({ form: { ...e.form, ...taken }, shown: { ...e.shown, ...taken } }, now);
}

/** A part a colleague changed meanwhile, as it is now: "the planning share is now 80%". */
export function partNowWords(now: SettingsForm, part: SettingsPart): string {
  const value = part === "pct" ? `${now.pct}%` : part === "from" ? (now.from ? formatDate(now.from) : "not set") : part === "days" ? `${now.days} days` : `${now[part].split("\n").join(", ")}${dueListWords(dueToSend(checklistSteps(now[part]), now[DUE_OF[part]]))}`;
  return `${PART_WORDS[part]} is now ${value}`;
}
