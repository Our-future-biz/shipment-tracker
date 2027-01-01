// "Create several" on a Co-Loading service's page (Council Outlay 19, K9): the next 4, 8 or 12 sailings, from the
// service's last one moved on by a week or two at a time. Pure; the server holds the same rules (api lib/coLoadingSeveral).

import { addDays } from "@/lib/date";
import { isoWeek, nextSailingStart, sailingFormError, sailingStepDays, sailingTitle, sailingWeek } from "./sailings";

export const SEVERAL_COUNTS = [4, 8, 12] as const;
export const SEVERAL_STEPS = [7, 14] as const;

type Listed = Parameters<typeof nextSailingStart>[0][number] & { voyage: string };
const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/** What every row has alike: the last sailing's ports, box and hours, and how many days before the departure its cut-offs are; null for none. */
export interface SeveralPlan {
  from: string;
  /** The first departure offered; "" when the last sailing says none. */
  first: string;
  step: number;
  shared: { pol: string; pod: string; hub: string; containerType: string; containerCount: number; cutoffTime: string; docsCutoffTime: string };
  cutoffLead: number | null;
  docsLead: number | null;
}

/** The plan the dialog opens with; null on a service with no sailing to go by. One that sails as needed starts at every week. */
export function severalPlan(sailings: readonly Listed[], frequency: string, today: string): SeveralPlan | null {
  const step = sailingStepDays(frequency) ?? 7;
  const start = nextSailingStart(sailings, step === 14 ? "bi_weekly" : "weekly", today);
  if (!start) return null;
  const { pol, pod, hub, containerType, containerCount, departureDate } = start.values;
  // The last sailing that says both: a cut-off of the next one that would be past already is not offered by nextSailingStart.
  const dated = [...sailings].filter((s) => s.departureDate).sort((a, b) => b.departureDate!.localeCompare(a.departureDate!));
  const cut = dated.find((s) => s.cutoffDate);
  const docs = dated.find((s) => s.docsCutoffDate);
  return {
    from: start.from,
    first: departureDate ?? "",
    step,
    shared: { pol, pod, hub, containerType, containerCount, cutoffTime: cut?.cutoffTime ?? "", docsCutoffTime: docs?.docsCutoffTime ?? "" },
    cutoffLead: cut ? days(cut.cutoffDate!, cut.departureDate!) : null,
    docsLead: docs ? days(docs.docsCutoffDate!, docs.departureDate!) : null,
  };
}

export interface SeveralRow {
  on: boolean;
  vessel: string;
  voyage: string;
  cutoffDate: string | null;
  docsCutoffDate: string | null;
  departureDate: string | null;
  /** How many days before its departure each cut-off is: another departure takes them along. Null for none. */
  cutoffLead: number | null;
  docsLead: number | null;
}

/** The day of a cut-off so many days before the departure; null for none, and for one already past. */
function dayBefore(departure: string, lead: number | null, today: string): string | null {
  const at = lead === null ? null : addDays(departure, -lead);
  return at !== null && at >= today ? at : null;
}

/** The rows of the preview: each named by the week it leaves in. A cut-off already past is left empty, and a week the service has is not ticked. */
export function severalRows(plan: SeveralPlan, first: string, step: number, count: number, sailings: readonly Listed[], today: string): SeveralRow[] {
  if (!first) return [];
  const { cutoffLead, docsLead } = plan;
  return Array.from({ length: count }, (_, i) => {
    const departureDate = addDays(first, i * step);
    const row = { on: true, vessel: `WEEK ${isoWeek(departureDate)}`, voyage: "", cutoffDate: dayBefore(departureDate, cutoffLead, today), docsCutoffDate: dayBefore(departureDate, docsLead, today), departureDate, cutoffLead, docsLead };
    return { ...row, on: alreadyThere(row, sailings) === null };
  });
}

/**
 * The rows laid anew over the ones on the screen: a row somebody changed (`changed`, by its place) keeps what was typed in it.
 * Another number of rows leaves it just as it is; another first departure or step (`moved`) moves its dates along.
 */
export function relaidRows(fresh: readonly SeveralRow[], now: readonly SeveralRow[], changed: ReadonlySet<number>, moved: boolean, today: string): SeveralRow[] {
  return fresh.map((row, i) => {
    const own = changed.has(i) ? now[i] : undefined;
    return own ? (moved ? withDeparture(own, row.departureDate, today) : own) : row;
  });
}

/** Another departure: its cut-offs move along, and a row still named by its week takes the week of the new day. */
export function withDeparture(row: SeveralRow, departureDate: string | null, today: string): SeveralRow {
  if (!departureDate) return { ...row, departureDate };
  const byWeek = /^WEEK \d+$/.test(row.vessel) && (!row.departureDate || row.vessel === `WEEK ${isoWeek(row.departureDate)}`);
  return { ...row, departureDate, vessel: byWeek ? `WEEK ${isoWeek(departureDate)}` : row.vessel, cutoffDate: dayBefore(departureDate, row.cutoffLead, today), docsCutoffDate: dayBefore(departureDate, row.docsLead, today) };
}

/** Another cut-off, or none: kept as many days before the departure from then on. */
export function withCutoff(row: SeveralRow, field: "cutoffDate" | "docsCutoffDate", day: string | null): SeveralRow {
  const lead = day === null ? null : row.departureDate ? days(day, row.departureDate) : row[field === "cutoffDate" ? "cutoffLead" : "docsLead"];
  return { ...row, [field]: day, [field === "cutoffDate" ? "cutoffLead" : "docsLead"]: lead };
}

const weekOf = (day: string) => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
const nameOf = (s: { vessel: string; voyage: string }) => `${sailingWeek(s.vessel) ?? s.vessel.trim().toLowerCase()}|${s.voyage.trim().toLowerCase()}`;

/**
 * The sailing the service has for this row: `same` - the server skips it - one that leaves on the same day or has the same
 * name within half a year; else one that leaves in the same week, which may still be wanted. Null for none.
 */
export function alreadyThere(row: Pick<SeveralRow, "vessel" | "voyage" | "departureDate" | "cutoffDate">, sailings: readonly Pick<Listed, "vessel" | "voyage" | "departureDate" | "cutoffDate">[]): { name: string; same: boolean } | null {
  const near = (s: Pick<Listed, "departureDate" | "cutoffDate">) => {
    const [a, b] = [row.departureDate ?? row.cutoffDate, s.departureDate ?? s.cutoffDate];
    return !a || !b || Math.abs(days(a, b)) < 183;
  };
  const twin = sailings.find((s) => (!!row.departureDate && s.departureDate === row.departureDate) || (nameOf(s) === nameOf(row) && near(s)));
  if (twin) return { name: sailingTitle(twin), same: true };
  const week = row.departureDate && sailings.find((s) => s.departureDate && weekOf(s.departureDate) === weekOf(row.departureDate!));
  return week ? { name: sailingTitle(week), same: false } : null;
}

/** What is wrong with a ticked row, in words; null when it can be made. */
export function severalRowProblem(row: SeveralRow, shared: SeveralPlan["shared"], others: readonly SeveralRow[]): string | null {
  const missing = sailingFormError({ ...shared, ...row });
  if (missing) return missing;
  if (!row.departureDate) return "Give the departure date.";
  return others.some((o) => o !== row && o.on && (o.departureDate === row.departureDate || nameOf(o) === nameOf(row))) ? "Another row has the same name or leaves on the same day." : null;
}
