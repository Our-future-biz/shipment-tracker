// A Co-Loading service's sailings as the module shows them. Pure, so it is tested without React.
// The server checks the same (api lib/coLoadingSailing).

import { businessTime, businessToday } from "@/lib/date";
import { SAILING_STAGES, WEEK, sailingTitle, sailingWeek, stageHasLeft, stageOf, type SailingStage } from "@/lib/sailingWords";

export { SAILING_STAGES, sailingTitle, sailingWeek, stageHasLeft, stageOf, type SailingStage };

/** Whether the Voyage is needed: with a vessel's name, not with a week. */
export const voyageNeeded = (vessel: string): boolean => !sailingWeek(vessel);

/** What is missing from the form, in words, or null when it can be sent. */
export function sailingFormError(f: {
  vessel: string;
  voyage?: string;
  pol: string;
  pod: string;
  hub: string;
  containerType: string;
  cutoffDate?: string | null;
  docsCutoffDate?: string | null;
  departureDate?: string | null;
}): string | null {
  if (!f.vessel.trim()) return "Give the vessel, or the week it sails (WEEK 44).";
  // "WEEK 54" is a week that does not exist, not a vessel's name: said so, as the server says it (group run 9 Dec, LP-217).
  const wrongWeek = !sailingWeek(f.vessel) && WEEK.exec(f.vessel.trim());
  if (wrongWeek) return `Week ${Number(wrongWeek[1])} does not exist: write a week from 1 to 53 (WEEK 44).`;
  if (voyageNeeded(f.vessel) && !(f.voyage ?? "").trim())
    return "Give the voyage, or write the week in Vessel (WEEK 44) while the vessel is not known.";
  if (!f.pol) return "Give the Port of Loading.";
  if (!f.pod) return "Give the Port of Discharge.";
  if (!f.hub) return "Give the HUB.";
  if (!f.containerType) return "Pick the container type.";
  // Said before sending, as the server would (both YYYY-MM-DD, so they compare as text).
  if (f.cutoffDate && f.departureDate && f.cutoffDate > f.departureDate) return "The cut-off cannot be after the departure date.";
  if (f.docsCutoffDate && f.departureDate && f.docsCutoffDate > f.departureDate) return "The documents cut-off cannot be after the departure date.";
  return null;
}

/** Which of a sailing form's date fields were left with a part of a day in them. */
export type HalfDays = { cutoffDate?: boolean; docsCutoffDate?: boolean; departureDate?: boolean };

/** Why this date field cannot be saved, or null: a day typed in part reads as none, and would be saved as none - over the stored one (MJ31-3874). */
export const halfDayProblem = (half: HalfDays, form: { cutoffDate?: string | null; docsCutoffDate?: string | null; departureDate?: string | null }, field: keyof HalfDays): string | null =>
  half[field] && !form[field] ? "The date is not complete. Finish it, or empty the whole field for none." : null;

export const SAILING_STAGE_LABEL: Record<SailingStage, string> = { open: "Open", closed: "Closed for cargo", departed: "Departed", arrived: "Arrived", devanned: "Devanned" };
/** A stage's colour as a pill: open says nothing, closed warns, the rest are done. */
export const SAILING_STAGE_TONE: Record<SailingStage, "green" | "amber" | "slate"> = { open: "green", closed: "amber", departed: "slate", arrived: "slate", devanned: "slate" };
type CutOff = { stage?: string | null; cutoffDate?: string | null; cutoffTime?: string };
/** The time now on the company's clock, "HH:MM". */
const clock = () => businessTime(new Date());
/** Still Open, and past the day and hour its cargo had to be in by (Council Outlay 19, K12): a person still sets the stage. */
export const closedByCutoff = (s: CutOff, today = businessToday(), now = clock()): boolean => stageOf(s) === "open" && cutoffState(s.cutoffDate ?? null, today, s.cutoffTime, now) === "passed";
/** Linking to it asks for a reason: closed for cargo, any later stage, or past its cut-off. */
export const linkNeedsReason = (s: CutOff, today = businessToday(), now = clock()): boolean => stageOf(s) !== "open" || closedByCutoff(s, today, now);
/** Why linking to it asks for a reason, after "It is": "closed for cargo", "closed by its cut-off"; "" when it does not. */
export const closedWords = (s: CutOff, today = businessToday(), now = clock()): string => (stageOf(s) !== "open" ? SAILING_STAGE_LABEL[stageOf(s)].toLowerCase() : closedByCutoff(s, today, now) ? "closed by its cut-off" : "");
/** A cut-off as it is shown, with its hour where it has one: "20.12.2026 14:00"; "" for none. */
export const cutoffText = (day: string | null | undefined, time: string | null | undefined, dayWords: (day: string) => string): string => (day ? [dayWords(day), time].filter(Boolean).join(" ") : "");
/**
 * It is late: its departure date - without one, its cut-off - has passed and nobody has set it to Departed: a stage to bring
 * up to date, or a date to correct. Late by its cut-off it has not left (sailingDeparted). The server's board reads it the
 * same (coLoadingSailing.repository dueDay).
 */
export const stageBehind = (s: { stage?: string | null; departureDate: string | null; cutoffDate?: string | null }, today: string): boolean => {
  const due = s.departureDate ?? s.cutoffDate ?? null;
  return !stageHasLeft(s) && due !== null && due < today;
};

/**
 * The shipment statuses from before a departure: on a sailing that has left, a shipment still at one
 * of these has a status to bring up to date.
 */
const BEFORE_DEPARTURE = /^(Booking Confirmation Pending|Pick Up Date Pending From Customer|All Done - Waiting To Be Shipped)\b/;
export const statusBeforeDeparture = (status: string | null | undefined): boolean => BEFORE_DEPARTURE.test((status ?? "").trim());

/**
 * A sailing has left: its stage says so, or its departure date is before `today` (both YYYY-MM-DD).
 * One with no date and an early stage is still to come.
 */
export const sailingDeparted = (s: { departureDate: string | null; stage?: string | null }, today: string): boolean => stageHasLeft(s) || (s.departureDate !== null && s.departureDate < today);

/**
 * A service's sailings as its list shows them (Council Outlay 14, A2): those still to come by
 * departure, the soonest first and the ones with no date after them; then those that have left,
 * the last one to leave first. Within the same day, the one made first.
 */
export function sailingsInOrder<T extends { departureDate: string | null; createdAt: string; stage?: string | null }>(sailings: readonly T[], today: string): { coming: T[]; departed: T[] } {
  const byMade = (a: T, b: T) => a.createdAt.localeCompare(b.createdAt);
  const coming = sailings
    .filter((s) => !sailingDeparted(s, today))
    .sort((a, b) => (a.departureDate === null ? (b.departureDate === null ? byMade(a, b) : 1) : b.departureDate === null ? -1 : a.departureDate.localeCompare(b.departureDate) || byMade(a, b)));
  // One set to Departed with no date stands first among them: it left, and its date is still to be typed.
  const departed = sailings.filter((s) => sailingDeparted(s, today)).sort((a, b) => (b.departureDate ?? "9999").localeCompare(a.departureDate ?? "9999") || byMade(a, b));
  return { coming, departed };
}

const addDays = (day: string, days: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** The ISO week (1 to 53) a day falls in (YYYY-MM-DD). */
export function isoWeek(day: string): number {
  const d = new Date(Date.parse(`${day}T00:00:00Z`));
  // The Thursday of the day's week decides the year the week belongs to.
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  return Math.ceil(((d.getTime() - yearStart) / 86_400_000 + 1) / 7);
}

/** The Thursday of a week a Vessel names ("WEEK 44"), in the year that puts it nearest to `near` (YYYY-MM-DD). */
function weekThursday(week: string, near: string): string {
  const year = Number(near.slice(0, 4));
  // 4 January is always in the year's week 1.
  const days = [year - 1, year, year + 1].map((y) => {
    const jan4 = new Date(Date.UTC(y, 0, 4));
    return addDays(jan4.toISOString().slice(0, 10), 4 - (jan4.getUTCDay() || 7) + (Number(week.slice(5)) - 1) * 7);
  });
  const away = (day: string) => Math.abs(Date.parse(day) - Date.parse(near));
  return days.reduce((best, day) => (away(day) < away(best) ? day : best));
}

/** A week in Vessel that is not the week of the departure date, in words; null when they agree, or either is not given. A warning only. */
export function weekMismatchWords(vessel: string, departureDate: string | null | undefined): string | null {
  const week = sailingWeek(vessel);
  if (!week || !departureDate) return null;
  const leaves = isoWeek(departureDate);
  return week === `WEEK ${leaves}` ? null : `The Vessel says ${week}, but the departure date is in week ${leaves}. Check which one is right.`;
}

interface NamedSailing {
  vessel: string;
  voyage?: string;
  cutoffDate?: string | null;
  departureDate?: string | null;
}

/**
 * "Create new sailing" for a sailing the service has already - the same vessel, or week, and voyage - in words; null for
 * none. A week is the same one only within half a year: WEEK 10 of the next year is another. A warning only: the user decides.
 */
export function sameSailingWords(form: NamedSailing, sailings: readonly (NamedSailing & { createdAt: string })[], today: string): string | null {
  const plain = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();
  const name = (s: NamedSailing) => `${sailingWeek(s.vessel) ?? plain(s.vessel)}|${plain(s.voyage ?? "")}`;
  if (!form.vessel.trim()) return null;
  const week = sailingWeek(form.vessel);
  const thursday = week && weekThursday(week, form.departureDate ?? form.cutoffDate ?? today);
  const twin = sailings.find((s) => name(s) === name(form) && (!week || weekThursday(week, s.departureDate ?? s.cutoffDate ?? s.createdAt.slice(0, 10)) === thursday));
  return twin ? `This service already has the sailing ${sailingTitle({ vessel: twin.vessel, voyage: twin.voyage ?? "" })}. Check that you are not making it twice.` : null;
}

/** The containers with box costs that would be taken off, in words. */
export const droppedCostsWords = (dropped: readonly number[]): string =>
  `Container${dropped.length === 1 ? "" : "s"} ${dropped.join(", ")} ${dropped.length === 1 ? "has" : "have"} box costs: they are kept but no longer counted, so the profit rises.`;

/** A sailing that has left cannot be moved to leave on a day to come: its date is the day it left. In the server's words (lib/coLoadingSailing); null when it can be saved. */
export const departureNotYet = (s: { stage?: string | null; departureDate: string | null }, departureDate: string, today: string): string | null =>
  stageHasLeft(s) && departureDate > today && departureDate !== s.departureDate ? "The actual departure cannot be after today." : null;

/** How many days lie between two sailings of a service of this frequency; null for one that sails as needed. */
export const sailingStepDays = (frequency: string): number | null => (frequency === "weekly" ? 7 : frequency === "bi_weekly" ? 14 : null);

/**
 * What "Create new sailing" starts from (Council Outlay 14, A4): the service's last sailing with its
 * ports, HUB, container type and number of containers, and - for a weekly or bi-weekly service - the
 * next week's name with the cut-off and the departure moved on by 7 or 14 days. The last sailing is
 * the one that leaves last - or one with no departure date yet, when it was made after that one. A
 * named vessel is not carried over: the next one has another. After a pause the dates go on step by
 * step until the departure (or, without one, the cut-off) is `today` or later, so the form never
 * starts from a sailing that has left; a cut-off that would be past already is left empty. A week with
 * no date is counted on from the days it had (weekThursday), never to a week that is over. Null when the
 * service has no sailing yet. Everything stays editable.
 */
export function nextSailingStart(
  sailings: readonly { vessel: string; pol: string; pod: string; hub: string; containerType: string; containerCount: number; cutoffDate: string | null; cutoffTime?: string; docsCutoffDate?: string | null; docsCutoffTime?: string; departureDate: string | null; createdAt: string }[],
  frequency: string,
  today: string,
): { from: string; values: { vessel: string; voyage: string; pol: string; pod: string; hub: string; containerType: string; containerCount: number; cutoffDate: string | null; cutoffTime: string; docsCutoffDate: string | null; docsCutoffTime: string; departureDate: string | null } } | null {
  if (sailings.length === 0) return null;
  const madeLast = <T extends { createdAt: string }>(list: T[]) => [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const dated = [...sailings.filter((s) => s.departureDate !== null)].sort((a, b) => b.departureDate!.localeCompare(a.departureDate!) || b.createdAt.localeCompare(a.createdAt))[0];
  const undated = madeLast(sailings.filter((s) => s.departureDate === null && (!dated || s.createdAt > dated.createdAt)));
  const last = (undated ?? dated ?? madeLast([...sailings]))!;
  const step = sailingStepDays(frequency);
  let departureDate = step && last.departureDate ? addDays(last.departureDate, step) : null;
  let cutoffDate = step && last.cutoffDate ? addDays(last.cutoffDate, step) : null;
  // How many steps the new sailing is after the last one: more than one after a pause.
  let steps = 1;
  while (step && (departureDate ?? cutoffDate) !== null && (departureDate ?? cutoffDate)! < today) {
    departureDate = departureDate && addDays(departureDate, step);
    cutoffDate = cutoffDate && addDays(cutoffDate, step);
    steps += 1;
  }
  const week = sailingWeek(last.vessel);
  let vessel = "";
  if (step && week) {
    // The week the new departure falls in when it is known; else the last week counted on by its days, as many steps as the cut-off went on.
    let thursday = addDays(weekThursday(week, last.cutoffDate ?? last.createdAt.slice(0, 10)), steps * step);
    // With no date at all, on until the week's Sunday is today or later.
    while (!departureDate && !cutoffDate && addDays(thursday, 3) < today) thursday = addDays(thursday, step);
    vessel = `WEEK ${isoWeek(departureDate ?? thursday)}`;
  }
  if (cutoffDate && cutoffDate < today) cutoffDate = null;
  // The documents' cut-off goes on by as many steps, and each keeps its hour.
  let docsCutoffDate = step && last.docsCutoffDate ? addDays(last.docsCutoffDate, steps * step) : null;
  if (docsCutoffDate && docsCutoffDate < today) docsCutoffDate = null;
  return {
    from: last.vessel,
    values: { vessel, voyage: "", pol: last.pol, pod: last.pod, hub: last.hub, containerType: last.containerType, containerCount: last.containerCount, cutoffDate, cutoffTime: (cutoffDate && last.cutoffTime) || "", docsCutoffDate, docsCutoffTime: (docsCutoffDate && last.docsCutoffTime) || "", departureDate },
  };
}

/**
 * The sailing cargo is rolled to: the first one still to come that leaves after this one. One with
 * no departure date yet - this one or the one to go to - is judged by when it was made: it counts as
 * later only when it was made after this one, so an earlier week is never offered as "next" - nor is
 * one whose cut-off has passed (stageBehind). Null when there is none: then the sailing is picked by hand.
 */
export function nextSailingAfter<T extends { id: string; departureDate: string | null; cutoffDate?: string | null; createdAt: string; stage?: string | null }>(sailing: { id: string; departureDate: string | null; createdAt: string }, sailings: readonly T[], today: string): T | null {
  const coming = sailingsInOrder(sailings, today).coming.filter((s) => s.id !== sailing.id && !stageBehind(s, today));
  const madeAfter = (s: T) => s.createdAt > sailing.createdAt;
  if (!sailing.departureDate) return coming.find(madeAfter) ?? null;
  return coming.find((s) => (s.departureDate === null ? madeAfter(s) : s.departureDate >= sailing.departureDate!)) ?? null;
}

/** Why "Roll to next sailing" cannot be used while there is no next sailing: the service has none still to come, or only others that are not known to leave later. */
export const noNextWords = <T extends { id: string; departureDate: string | null; createdAt: string; stage?: string | null }>(sailing: { id: string }, sailings: readonly T[], today: string): string =>
  sailingsInOrder(sailings, today).coming.some((s) => s.id !== sailing.id)
    ? "No later sailing of this service is known: pick another one with Move to another sailing, or create the next one on the service's page."
    : "This service has no other sailing still to come: create the next one on the service's page.";

/** The ticked shipments that left the sailing while the dialog about them was open, by name; null for none. */
export function leftMeanwhileWords(opened: readonly { id: string; jobNumber: string }[], linked: readonly { id: string }[]): string | null {
  const gone = opened.filter((o) => !linked.some((s) => s.id === o.id));
  if (gone.length === 0) return null;
  const one = gone.length === 1;
  return `${gone.map((g) => g.jobNumber).join(", ")} ${one ? "is" : "are"} no longer on this sailing: ${one ? "it was" : "they were"} moved or taken off meanwhile.${gone.length === opened.length ? " Nothing is left to do here." : ""}`;
}

/** The cut-off beside today, in words: "today" ("today at 14:00" with its hour given), "in 2 days", "3 days ago"; "" with no cut-off. Both YYYY-MM-DD. */
export function cutoffWords(cutoffDate: string | null, today: string, time = ""): string {
  if (!cutoffDate) return "";
  const days = Math.round((Date.parse(`${cutoffDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (Number.isNaN(days)) return "";
  if (days === 0) return time ? `today at ${time}` : "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  return days > 0 ? `in ${days} days` : `${-days} days ago`;
}

/** The days before a cut-off from which it shows amber (Council Outlay 14, D9). */
export const CUTOFF_NEAR_DAYS = 3;

/** How a cut-off stands beside today: "passed" (red), "near" (amber, within 3 days), or "far". "" with no cut-off. With an hour ("HH:MM") it passes at that hour, without one at the end of its day. */
export function cutoffState(cutoffDate: string | null, today: string, time = "", now = clock()): "passed" | "near" | "far" | "" {
  if (!cutoffDate) return "";
  const days = Math.round((Date.parse(`${cutoffDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (Number.isNaN(days)) return "";
  return days < 0 || (days === 0 && !!time && time <= now) ? "passed" : days <= CUTOFF_NEAR_DAYS ? "near" : "far";
}

/** What stands against cargo still going on a sailing: "closed for cargo, cut-off passed 3 days ago"; "" when nothing does. */
export function lateWords(sailing: { stage?: string; cutoffDate: string | null; cutoffTime?: string }, today: string): string {
  const passed = cutoffState(sailing.cutoffDate, today, sailing.cutoffTime) === "passed";
  return [stageOf(sailing) !== "open" ? SAILING_STAGE_LABEL[stageOf(sailing)].toLowerCase() : "", passed ? `cut-off passed ${cutoffWords(sailing.cutoffDate, today, sailing.cutoffTime)}` : ""].filter(Boolean).join(", ");
}

/** The colour of a cut-off's remark. */
export const CUTOFF_TONE = { passed: "text-red-600", near: "text-amber-700", far: "text-slate-500", "": "" } as const;

/** What "Edit sailing" would change, as the request sends it: only the facts that differ, with the details always. */
export function sailingEditOf(
  sailing: { vessel: string; voyage: string; pol: string; pod: string; hub: string; containerType: string },
  form: { vessel: string; voyage: string; pol: string; pod: string; hub: string; containerType: string; containerCount: number; cutoffDate: string | null; cutoffTime: string; docsCutoffDate: string | null; docsCutoffTime: string; departureDate: string | null },
) {
  const facts = (["vessel", "voyage", "pol", "pod", "hub", "containerType"] as const).filter((k) => form[k].trim() !== sailing[k]);
  return { containerCount: form.containerCount, cutoffDate: form.cutoffDate, cutoffTime: form.cutoffDate ? form.cutoffTime : "", docsCutoffDate: form.docsCutoffDate, docsCutoffTime: form.docsCutoffDate ? form.docsCutoffTime : "", departureDate: form.departureDate, ...Object.fromEntries(facts.map((k) => [k, form[k].trim()])) };
}

/** The fields "Edit sailing" shows, with their names in words. */
const EDIT_FIELDS = [
  ["vessel", "Vessel"],
  ["voyage", "Voyage"],
  ["pol", "Port of Loading"],
  ["pod", "Port of Discharge"],
  ["hub", "HUB"],
  ["containerType", "Container type"],
  ["containerCount", "Containers"],
  ["cutoffDate", "Cut-off"],
  ["cutoffTime", "Cut-off hour"],
  ["docsCutoffDate", "Documents cut-off"],
  ["docsCutoffTime", "Documents cut-off hour"],
  ["departureDate", "Departure date"],
] as const;
type EditField = (typeof EDIT_FIELDS)[number][0];
type EditValues = Partial<Record<EditField, string | number | null>>;

/**
 * "Edit sailing" refused because a colleague changed the sailing meanwhile, and the sailing read
 * again (Test Council S1-10): the form takes the colleague's value of each field the person had not
 * touched - so saving again does not put the old value back over theirs - and keeps what the person
 * typed. `changed`: the fields the colleague changed, with the new value, to show; `shown`: the
 * sailing as it is now, what the next save is judged against.
 */
export function rebaseEdit<F extends EditValues, S extends EditValues>(form: F, shown: S, now: S): { form: F; shown: S; changed: { field: EditField; label: string; now: string | null }[] } {
  const next = { ...form };
  const changed: { field: EditField; label: string; now: string | null }[] = [];
  const same = (a: unknown, b: unknown) => (a ?? "") === (b ?? "");
  for (const [field, label] of EDIT_FIELDS) {
    if (same(shown[field], now[field])) continue;
    changed.push({ field, label, now: now[field] === null || now[field] === "" ? null : String(now[field]) });
    if (same(form[field], shown[field])) (next as EditValues)[field] = now[field] ?? (typeof form[field] === "string" ? "" : null);
  }
  return { form: next, shown: now, changed };
}

/**
 * Once the sailing has left, its departure date is the day it left: only managers and admins move
 * it (Test Council S1-Q2 (b)); before that anyone does, as the vessel slips. The server judges the same.
 */
export const mayMoveDeparture = (s: { stage?: string | null }, isManager: boolean): boolean => isManager || !stageHasLeft(s);

/**
 * "Edit sailing" when fields became locked while it was open - box costs were entered (`box`: the container type and the
 * number of containers), or the sailing left (`departure`: its departure date) - and something else was typed in them: they
 * go back to the value stored `now`, in the form and in what the next save is judged against, or nothing else could be
 * saved. A field not typed in is left to rebaseEdit. `back`: the fields put back, with their value, to say so.
 */
export function putBackLocked<F extends EditValues, S extends EditValues>(form: F, shown: S, now: S, locks: { box: boolean; departure: boolean }): { form: F; shown: S; back: { field: EditField; label: string; now: string | null }[] } {
  const [nextForm, nextShown] = [{ ...form }, { ...shown }];
  const back: { field: EditField; label: string; now: string | null }[] = [];
  const same = (a: unknown, b: unknown) => (a ?? "") === (b ?? "");
  for (const [field, label] of EDIT_FIELDS) {
    const isLocked = field === "departureDate" ? locks.departure : (field === "containerType" || field === "containerCount") && locks.box;
    if (!isLocked || same(form[field], shown[field]) || same(form[field], now[field])) continue;
    back.push({ field, label, now: now[field] === null || now[field] === "" ? null : String(now[field]) });
    (nextForm as EditValues)[field] = now[field] ?? (typeof form[field] === "string" ? "" : null);
    (nextShown as EditValues)[field] = now[field];
  }
  return { form: nextForm, shown: nextShown, back };
}

/** Why a sailing cannot be removed while it has its Master Job, by its MCZ number; null when none is known. In the server's words (lib/coLoadingSailing). */
export const masterJobKeepsSailing = (mczNumber: string | null | undefined): string | null =>
  mczNumber ? `This sailing has the Master Job ${mczNumber}: unlink it on Linked shipments first.` : null;

/** The board's count of the sailings that slipped longer ago than it lists (Test Council S1-09), in words; "" for none. */
export const slippedBeforeWords = (n: number): string =>
  n <= 0 ? "" : `${n === 1 ? "1 older sailing is" : `${n} older sailings are`} still Open or Closed for cargo with a departure date (or, without one, a cut-off) more than 60 days ago: set ${n === 1 ? "it" : "them"} to Departed, or correct the date, on the service's page.`;

/** A sailing's own page, under its service's: /co-loading/<service>/sailings/<sailing>. */
export const sailingHref = (s: { id: string; serviceId: string }, fromQuote?: string) =>
  `/co-loading/${s.serviceId}/sailings/${s.id}${fromQuote ? `?quote=${encodeURIComponent(fromQuote)}` : ""}`;

/** The sailing's page with only the shipments that are not in the hub yet (Council Outlay 19, K6). */
export const notInHubHref = (s: { id: string; serviceId: string }) => `${sailingHref(s)}?tab=shipments&in=missing`;

// A sales quote's reference (QCZLCL20261204003, -2, -R1), as sales/_lib/salesQuote.ts checks it.
const QUOTE_REF = /^QCZ(?:RAIL|ROAD|AIR|FCL|LCL|BB)?[0-9]{8}[0-9]{3,}(-[0-9]+)?(-R[0-9]+)?$/;

/**
 * The quote a sailing was opened from (Next sailings in a Sea LCL quote: ?quote=<Sales Reference>),
 * for the way back to it; null for anything that is not a quote's reference.
 */
export function quoteBackOf(query: Pick<URLSearchParams, "get">): string | null {
  const ref = query.get("quote")?.trim() ?? "";
  return QUOTE_REF.test(ref) ? ref : null;
}

/** The tabs of a sailing's page, in order: the first is the one it opens on. */
export const SAILING_TABS = [
  { key: "box", label: "Box utilization" },
  { key: "shipments", label: "Linked shipments" },
  { key: "log", label: "Checklist and history" },
  { key: "earnings", label: "Earnings" },
] as const;
export type SailingTab = (typeof SAILING_TABS)[number]["key"];

/** The tabs a person sees: Earnings is for managers and admins only (Council Outlay 13, D14). */
export const sailingTabsFor = (manager: boolean) => SAILING_TABS.filter((t) => manager || t.key !== "earnings");

/** The tab an address asks for (?tab=), the first one for anything else - or for a tab the person may not see. */
export const sailingTabOf = (asked: string | null, manager = true): SailingTab =>
  sailingTabsFor(manager).find((t) => t.key === asked)?.key ?? "box";

// ---- arrival (Owl Council 2, S7) ----------------------------------------------------------------
// A sailing's estimated arrival at the port of discharge and the day its cargo is available at the
// hub, from its departure and its service's transit days. An estimate, not the carrier's ETA - until
// the sailing's Master Job carries the carrier's ETA or the ATA (Test Council S2-12).

/** The box's arrival as the sailing's Master Job holds it: the carrier's ETA, the ATA, and the hub day from them. */
export interface MasterJobArrival {
  estimatedArrival?: string | null;
  actualArrival?: string | null;
  availableAtHub?: string | null;
}

/**
 * The carrier's ETA as it may be told, or null: one before the departure is the ETA from before the sailing was moved,
 * so the arrival worked out from the new departure is told instead.
 */
export const carrierEta = (masterJob: MasterJobArrival | null | undefined, departureDate: string | null | undefined): string | null => {
  const eta = masterJob?.estimatedArrival || null;
  return eta && departureDate && eta < departureDate ? null : eta;
};

/**
 * The sailing's arrival in words; "" when none is known. `fmt` writes a date. Once the sailing's
 * Master Job carries the ATA or the carrier's ETA, that is the arrival: "ATA 14.12.2026 · at hub
 * 17.12.2026", "carrier's ETA 14.12.2026 · …". Without it, the arrival is worked out from the departure
 * date and the service's transit days: "planned ETA 12.12.2026 · at hub 15.12.2026" before the sailing
 * leaves; once it has left, "… (estimated from its departure date)" - for a sailing that left before
 * "Departed" wrote the day it left, that date is still the planned one (Test Council S2-12).
 * A sailing in a list carries its Master Job's arrival itself (`masterJobArrival`).
 */
export function arrivalWords(
  s: { departureDate?: string | null; etaPort?: string | null; availableAtHub?: string | null; stage?: string | null; masterJobArrival?: MasterJobArrival | null },
  fmt: (d: string) => string,
  masterJob: MasterJobArrival | null | undefined = s.masterJobArrival,
): string {
  const atHub = (day: string | null | undefined) => (day ? ` · at hub ${fmt(day)}` : "");
  if (masterJob?.actualArrival) return `ATA ${fmt(masterJob.actualArrival)}${atHub(masterJob.availableAtHub)}`;
  const eta = carrierEta(masterJob, s.departureDate);
  if (eta) return `carrier's ETA ${fmt(eta)}${atHub(masterJob?.availableAtHub)}`;
  if (!s.etaPort) return "";
  const words = `ETA ${fmt(s.etaPort)}${atHub(s.availableAtHub)}`;
  return s.stage && stageHasLeft(s) ? `${words} (estimated from its departure date)` : `planned ${words}`;
}

/**
 * "18 days at sea · 3 days to the hub"; "" when not set. Both in calendar days, as they are typed: a
 * hub day on a weekend or a holiday moves to the next working day (Test Council S2-09, Review money minor 7).
 */
export function transitWords(t: { transitDays: number | null; hubDays: number | null }): string {
  if (t.transitDays === null) return "";
  return `${t.transitDays} day${t.transitDays === 1 ? "" : "s"} at sea${t.hubDays !== null ? ` · ${t.hubDays} day${t.hubDays === 1 ? "" : "s"} to the hub` : ""}`;
}

/**
 * What a stage change did to the shipments' actual departure, for its message; "" when it was asked for nothing. With no
 * shipment on the sailing there was nothing to write, so nothing is said; a 0 with something to put right by hand (`notes`) is.
 */
export function atdDoneWords(atd: { written: number; cleared?: number; notes: readonly string[] } | null | undefined): string {
  if (!atd) return "";
  const count = atd.cleared ?? atd.written;
  if (count === 0 && atd.notes.length === 0) return "";
  return ` · actual departure ${atd.cleared !== undefined ? "cleared on" : "written to"} ${count === 1 ? "1 shipment" : `${count} shipments`}`;
}

/** The planned dates a sailing set back got again, for the same message: " · departure date back to 08.01.2027, cut-off back to 06.01.2027"; "" when neither moved. */
export function datesBackWords(was: { departureDate?: string | null; cutoffDate?: string | null }, now: { departureDate?: string | null; cutoffDate?: string | null }, dayWords: (day: string) => string): string {
  const back = (name: string, from: string | null | undefined, to: string | null | undefined) => ((from ?? "") === (to ?? "") ? "" : to ? `${name} back to ${dayWords(to)}` : `${name} cleared: none was planned`);
  const parts = [back("departure date", was.departureDate, now.departureDate), back("cut-off", was.cutoffDate, now.cutoffDate)].filter(Boolean);
  return parts.length ? ` · ${parts.join(", ")}` : "";
}

/** How many shipments one link takes: the server refuses more (lib/coLoadingSailing LINK_AT_ONCE_MAX). */
export const LINK_AT_ONCE_MAX = 200;
/** Said while more are ticked than one link takes; null otherwise. */
export const tooManyWords = (ticked: number): string | null =>
  ticked > LINK_AT_ONCE_MAX ? `${ticked} shipments are ticked: at most ${LINK_AT_ONCE_MAX} are linked at once. Untick ${ticked - LINK_AT_ONCE_MAX}, and link the rest after.` : null;

/**
 * The ticks that stay in Link shipments after the server refused the link: a shipment the list offered and offers no more,
 * or one the refusal names that is not on offer now, went on a sailing meanwhile. A tick from another search, still free, stays.
 */
export function stillToLink(selected: readonly string[], offered: readonly { id: string }[], now: readonly { id: string }[], refusal: string, jobNumberOf: (id: string) => string | undefined): string[] {
  const wasOffered = new Set(offered.map((s) => s.id));
  const isOffered = new Set(now.map((s) => s.id));
  return selected.filter((id) => {
    if (isOffered.has(id)) return true;
    const job = jobNumberOf(id);
    return !wasOffered.has(id) && !(job && new RegExp(`(^|[^A-Za-z0-9])${job}([^A-Za-z0-9]|$)`).test(refusal));
  });
}
