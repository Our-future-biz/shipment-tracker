// Where each shipment stands in its sailing's box, marked by hand (Owl Council 2, L1), as the module
// shows it. Pure, so it is tested without React. The server holds the same rules (api
// lib/coLoadingLoadState) and judges them again under the sailing's lock.

import { SAILING_STAGE_LABEL, SAILING_STAGES, stageHasLeft, stageOf, type SailingStage } from "./sailings";

export const LOAD_STATES = ["booked", "in_hub", "loaded", "short_shipped"] as const;
export type LoadState = (typeof LOAD_STATES)[number];
export const LOAD_STATE_LABEL: Record<LoadState, string> = { booked: "Booked", in_hub: "In hub", loaded: "Loaded", short_shipped: "Short-shipped" };
/** What each mark says, for the menu that sets it. */
export const LOAD_STATE_HINT: Record<LoadState, string> = {
  booked: "It has a place in the box",
  in_hub: "Its cargo is where the box is packed",
  loaded: "It went into the box",
  short_shipped: "It was left behind",
};
export const LOAD_STATE_TONE: Record<LoadState, "slate" | "indigo" | "green" | "red"> = { booked: "slate", in_hub: "indigo", loaded: "green", short_shipped: "red" };
/** A mark as read: anything unknown is Booked, the mark a link starts with. */
export const loadStateOf = (row: { loadState?: string | null } | null | undefined): LoadState => ((LOAD_STATES as readonly string[]).includes(row?.loadState ?? "") ? (row!.loadState as LoadState) : "booked");

/** A box's row as the marks read it. */
export interface MarkedRow {
  counted: boolean;
  loadState?: string | null;
}

/** The counted shipments nobody has yet said sailed or stayed: Booked or In hub. A cancelled one is not counted. */
export const unmarkedCount = (rows: readonly MarkedRow[]): number => rows.filter((r) => r.counted && ["booked", "in_hub"].includes(loadStateOf(r))).length;

/** How many counted shipments carry each mark. */
export function markCounts(rows: readonly MarkedRow[]): Record<LoadState, number> {
  const out: Record<LoadState, number> = { booked: 0, in_hub: 0, loaded: 0, short_shipped: 0 };
  for (const r of rows) if (r.counted) out[loadStateOf(r)]++;
  return out;
}

/** The marks of a box in one line, the ones in use only: "9 loaded · 1 short-shipped · 2 booked"; "" for an empty box. */
export function marksLine(rows: readonly MarkedRow[]): string {
  const counts = markCounts(rows);
  return (["loaded", "short_shipped", "in_hub", "booked"] as const)
    .filter((s) => counts[s] > 0)
    .map((s) => `${counts[s]} ${LOAD_STATE_LABEL[s].toLowerCase()}`)
    .join(" · ");
}

/**
 * What picking a stage does, before the server is asked:
 * - "set": it is simply set.
 * - "confirm": the sailing leaves while `unmarked` counted shipments are neither Loaded nor
 *   Short-shipped - the one who sets the stage is asked to say that they were loaded.
 * - "reason": a manager closes it for cargo while a party aboard matched in sanctions screening -
 *   asked why it goes ahead (Test Council S2-Q2 (b)).
 * - "denied": the sailing has left and the stage is an earlier one, or a screening match is
 *   aboard: managers and admins only.
 * The server judges the same again.
 */
export type StagePick = { kind: "set" } | { kind: "confirm"; unmarked: number } | { kind: "reason" } | { kind: "denied"; why: string };

/** The sailing leaves with this pick: from Open or Closed for cargo to Departed or a later stage. Departed's dialog opens for every such pick (Test Council S1-12). */
export const isLeaving = (sailing: { stage?: string | null }, next: SailingStage): boolean => stageHasLeft({ stage: next }) && !stageHasLeft(sailing);

/** A manager sets a sailing that has left back to Open or Closed for cargo: asked whether to clear the actual departure it wrote (Test Council S1-08). */
export const isSetBack = (sailing: { stage?: string | null }, next: SailingStage): boolean => stageHasLeft(sailing) && !stageHasLeft({ stage: next });

export function stagePick(sailing: { stage?: string | null }, next: SailingStage, context: { unmarked: number; isManager: boolean; screeningHits?: number }): StagePick {
  const now = stageOf(sailing);
  const back = SAILING_STAGES.indexOf(next) < SAILING_STAGES.indexOf(now);
  if (stageHasLeft(sailing) && back && !context.isManager) return { kind: "denied", why: `This sailing is set to ${SAILING_STAGE_LABEL[now]}: only managers and admins set it back.` };
  const goesAhead = isLeaving(sailing, next) || (now === "open" && next === "closed");
  if (goesAhead && (context.screeningHits ?? 0) > 0) {
    if (!context.isManager) return { kind: "denied", why: `A party on this sailing matched in sanctions screening: only a manager sets it to ${SAILING_STAGE_LABEL[next]}, with the reason.` };
    if (!isLeaving(sailing, next)) return { kind: "reason" };
  }
  if (isLeaving(sailing, next) && context.unmarked > 0) return { kind: "confirm", unmarked: context.unmarked };
  return { kind: "set" };
}

/**
 * The day "Departed" starts from (Test Council S1-02): the actual departure already recorded - the
 * sailing's Master Job's, else the day the counted Loaded shipments (`loaded`, their ids) carry, but
 * only when more than half of them carry that same one: a stale ATD one rolled shipment brought
 * along is no day the box left (Review R1-m2) - so the dialog shows it and does not offer the
 * planned day over it; else the planned departure once it has come, else today.
 */
export function departureDayOf(
  sailing: { departureDate?: string | null },
  recorded: { masterJob: { actualDeparture: string | null } | null; recorded: readonly { shipmentId: string; actualDeparture: string }[] } | null,
  today: string,
  loaded: readonly string[] = [],
): string {
  if (recorded?.masterJob?.actualDeparture) return recorded.masterJob.actualDeparture;
  const sailed = new Set(loaded);
  const counts = new Map<string, number>();
  for (const r of recorded?.recorded ?? []) if (sailed.has(r.shipmentId)) counts.set(r.actualDeparture, (counts.get(r.actualDeparture) ?? 0) + 1);
  const [most] = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  if (most && most[1] * 2 > sailed.size) return most[0];
  return sailing.departureDate && sailing.departureDate <= today ? sailing.departureDate : today;
}

/** An ATD already recorded that differs from the day, as the dialog asks "replace or leave": `onMasterJob`, replacing it is the Master Job's own write. */
export type DifferingAtd = { what: string; actualDeparture: string; onMasterJob: boolean };

/**
 * The ATDs already recorded that differ from the day typed, for the dialog to ask "replace or leave" (Test Council
 * S1-02). The departure preview names them as the step weighs them (Review R1-m1): this is what an older API, which
 * names none, leaves the dialog to work out from what it shows.
 */
export function differingAtds(recorded: { masterJob: { mczNumber: string; actualDeparture: string | null } | null; recorded: readonly { jobNumber: string; actualDeparture: string }[] } | null, day: string): DifferingAtd[] {
  if (!recorded || !day) return [];
  return [
    ...(recorded.masterJob?.actualDeparture && recorded.masterJob.actualDeparture !== day ? [{ what: `Master Job ${recorded.masterJob.mczNumber}`, actualDeparture: recorded.masterJob.actualDeparture, onMasterJob: true }] : []),
    ...recorded.recorded.filter((r) => r.actualDeparture !== day).map((r) => ({ what: r.jobNumber, actualDeparture: r.actualDeparture, onMasterJob: false })),
  ];
}

/**
 * The "Replace" tick in words (Test Council S1-02, Review R1-m1), saying what unticked keeps: theirs stays - and, for a
 * day on the Master Job or one of its houses, the Master Job is not written, so none of its houses takes the day.
 */
export function replaceWords(differing: readonly DifferingAtd[], day: string, format: (d: string) => string): string {
  const one = differing.length === 1;
  const masterJob = differing.some((d) => d.onMasterJob);
  return `Replace the ${one ? "one" : differing.length} that ${one ? "differs" : "differ"} (${differing.map((d) => `${d.what} ${format(d.actualDeparture)}`).join(", ")}) with ${format(day)} - unticked, theirs stays${masterJob ? " and the Master Job is not written: none of its houses takes this day" : ""}`;
}

/** A not-sailed house's place in words (Test Council S1-01, Review R1-M2): "short-shipped", "on WEEK 52", "on no sailing". */
export function notSailedWords(h: { place: string; sailing?: string }): string {
  if (h.place === "short_shipped") return "short-shipped";
  if (h.place === "unmarked") return "not marked Loaded";
  if (h.place === "other_sailing") return h.sailing ? `on ${h.sailing}` : "on another sailing";
  if (h.place === "off_sailing") return "on no sailing";
  return h.place;
}

/**
 * The Master Job's houses that will not sail in the box when the stage is set: those the dialog's
 * "the rest was loaded" makes Loaded are not among them.
 */
export const notSailingWith = <T extends { place: string }>(notSailed: readonly T[], restLoaded: boolean): T[] => notSailed.filter((h) => !(restLoaded && h.place === "unmarked"));

/**
 * What Departed's dialog asks about the Master Job's houses that will not sail (Review R1-M2): the
 * short-shipped ones and those on another sailing get the tick "Take them off the Master Job first",
 * on by default; those on no sailing may well be in the box - nobody linked them - so whether they
 * sailed in it is asked, with no answer given for the person.
 */
export function departureAsks<T extends { place: string }>(notSailing: readonly T[]): { toTakeOff: T[]; offSailing: T[] } {
  return { toTakeOff: notSailing.filter((h) => h.place === "short_shipped" || h.place === "other_sailing"), offSailing: notSailing.filter((h) => h.place === "off_sailing") };
}

/**
 * The answer about the houses on no sailing: they sailed in this box, they are taken off the Master Job first, or they
 * are left on it - then the Master Job's ATD is not written, and the loaded shipments in no Master Job still get theirs:
 * the way out when such a house is someone else's (second review, Minor 2).
 */
export type OffSailingAnswer = "sailed" | "take_off" | "leave_on";

/** The houses an answer was given for, the same whatever order they are read in. */
const housesKey = (houses: readonly { shipmentId: string }[]): string => houses.map((h) => h.shipmentId).sort().join(" ");

/** An answer as given: for exactly these houses on no sailing. */
export type OffSailingGiven = { answer: OffSailingAnswer; houses: string };

/** The answer given, kept with the houses it was given for. */
export const offSailingGiven = (answer: OffSailingAnswer, offSailing: readonly { shipmentId: string }[]): OffSailingGiven => ({ answer, houses: housesKey(offSailing) });

/**
 * The answer that holds for the houses on no sailing the dialog lists now: none once that list is another than the one
 * it was given for - after a refused Set reads the Master Job again, a house added to it since is answered for by
 * nobody (second review, Minor 3).
 */
export const offSailingAnswerFor = (given: OffSailingGiven | null, offSailing: readonly { shipmentId: string }[]): OffSailingAnswer | null =>
  given && given.houses === housesKey(offSailing) ? given.answer : null;

/**
 * The houses a stage change names, exactly as the dialog showed them (Review R1-M2): those to take
 * off the Master Job first - ticked ones, and the ones on no sailing answered "No" - and those on no
 * sailing answered "Yes, in this box"; left on the Master Job, they are in neither. Nothing while the
 * ATD is not written.
 */
export function departureIds(
  asks: { toTakeOff: readonly { shipmentId: string }[]; offSailing: readonly { shipmentId: string }[] },
  choices: { writeAtd: boolean; takeOff: boolean; offSailing: OffSailingAnswer | null },
): { leaveMasterJobIds: string[]; sailedInBoxIds: string[] } {
  if (!choices.writeAtd) return { leaveMasterJobIds: [], sailedInBoxIds: [] };
  const off = asks.offSailing.map((h) => h.shipmentId);
  return {
    leaveMasterJobIds: [...(choices.takeOff ? asks.toTakeOff.map((h) => h.shipmentId) : []), ...(choices.offSailing === "take_off" ? off : [])],
    sailedInBoxIds: choices.offSailing === "sailed" ? off : [],
  };
}

/**
 * The red warning of Departed's dialog: the shipments writing the ATD would change that the person may not (Review
 * R1-m10), and the ways out. A cancelled house still on the Master Job is named as such - its save writes it - with how
 * it comes off (second review, Minor 4); one the dialog would take off can be left on instead, the Master Job's ATD then
 * unwritten and the rest written (Minor 2). Null when there is none.
 */
export function notYoursWords(notYours: readonly string[], context: { cancelled: readonly string[]; takenOff: readonly string[] }): string | null {
  if (notYours.length === 0) return null;
  const cancelled = notYours.filter((j) => context.cancelled.includes(j));
  const takenOff = notYours.filter((j) => context.takenOff.includes(j) && !cancelled.includes(j));
  const listed = notYours.map((j) => (cancelled.includes(j) ? `${j} (cancelled, still on the Master Job)` : j)).join(", ");
  const list = (jobs: readonly string[]) => (jobs.length <= 1 ? (jobs[0] ?? "") : `${jobs.slice(0, -1).join(", ")} and ${jobs.at(-1)}`);
  return [
    `Only their Handled By or Holiday Cover, or a manager, can change ${listed}: writing the ATD would be refused.`,
    ...(cancelled.length > 0 ? [`${cancelled.length === 1 ? "A cancelled one comes" : "Cancelled ones come"} off on the Master Job's page, or by ${cancelled.length === 1 ? "its" : "their"} Person in Charge.`] : []),
    ...(takenOff.length > 0 ? [`Leave ${list(takenOff)} on the Master Job instead: its ATD is then not written, the shipments in no Master Job still get it.`] : []),
    "Or untick writing the ATD to set the stage alone, or ask them.",
  ].join(" ");
}

/**
 * The screening matches a manager's step is to count (Review R1-m4): whatever `read` says - when the
 * Customer Database could not be read, `hits` holds the matches recorded for names typed by hand.
 * None while the card is not read: the server judges again.
 */
export const knownScreeningHits = (screening: { hits: number } | null | undefined): number => screening?.hits ?? 0;

/**
 * What a move to another sailing did, for the message after it (Owl Council 2, L4): how many moved
 * and where, what went with them, and - `notes` - what was not done, each a sentence.
 */
export function moveWords(result: { moved: number; copied: number; leftMasterJob: number; notes: readonly string[] }, toName: string): { done: string; notes: string[] } {
  const parts = [`${result.moved === 1 ? "1 shipment" : `${result.moved} shipments`} moved${toName ? ` to ${toName}` : ""}`];
  if (result.copied > 0) parts.push(`vessel and dates written to ${result.copied}`);
  if (result.leftMasterJob > 0) parts.push(`${result.leftMasterJob} taken off the old Master Job`);
  return { done: parts.join(" · "), notes: [...result.notes] };
}

/** Taking a shipment off this sailing asks for a reason: once it is closed for cargo, or has left. */
export const removalNeedsReason = (sailing: { stage?: string | null }): boolean => stageOf(sailing) !== "open";

/**
 * Once a sailing has left, its marks are what customers were told on (Test Council S1-06): anyone
 * moves a shipment between Loaded and Short-shipped, only managers and admins set one back to
 * Booked or In hub. The marks this person may pick; the server judges the same.
 */
export const marksAllowed = (sailing: { stage?: string | null }, isManager: boolean): LoadState[] => (stageHasLeft(sailing) && !isManager ? ["loaded", "short_shipped"] : [...LOAD_STATES]);

/** The usual reasons a shipment leaves a closed box, to pick from; any other is typed. */
export const REMOVAL_REASONS = ["Shipper cancelled", "Cargo not ready", "Short-shipped", "Customs hold", "Dangerous goods refused"] as const;
