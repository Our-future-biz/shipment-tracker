// Where each shipment stands in its sailing's box, marked by hand (Owl Council 2, L1), as the module
// shows it. Pure, so it is tested without React. The server holds the same rules (api
// lib/coLoadingLoadState) and judges them again under the sailing's lock.

import { CANCELLED_STATUS } from "@/lib/enums";
import { filledWords } from "@/lib/sailingFacts";
import { SAILING_STAGE_LABEL, SAILING_STAGES, stageHasLeft, stageOf, type SailingStage } from "./sailings";

export const LOAD_STATES = ["booked", "in_hub", "loaded", "short_shipped"] as const;
export type LoadState = (typeof LOAD_STATES)[number];
export const LOAD_STATE_LABEL: Record<LoadState, string> = { booked: "Booked", in_hub: "In hub", loaded: "Loaded", short_shipped: "Short-shipped" };
/** The menu's "Loaded in part": Loaded, with how many of its colli went in. */
export const LOAD_PART = "loaded_part";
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

/** How many parties aboard matched, as the server's refusal says it: "A party on this sailing matched", "2 parties on this sailing matched". */
export const partiesMatchedWords = (hits: number): string => `${hits === 1 ? "A party" : `${hits} parties`} on this sailing matched in sanctions screening`;

/** Parties nobody screened hold a sailing as a match does (Council Outlay 19, C1), in the words of the dialog. */
export const partiesUnscreenedWords = (unscreened: number): string => `${unscreened === 1 ? "A party on this sailing was" : `${unscreened} parties on this sailing were`} not screened, or ${unscreened === 1 ? "its" : "their"} screening has run out`;

/** Dangerous goods nobody named hold it too (Council Outlay 19, C4), in the words of the dialog. */
export const dangerousUnnamedWords = (n: number): string => `${n === 1 ? "A dangerous shipment has" : `${n} dangerous shipments have`} no UN number and class`;

/**
 * What holds a change of stage back until a manager says why, in words, as the server judges it (lib/coLoadingLoadState
 * goAheadHolds): a screening match, parties nobody screened and dangerous goods nobody named hold closing for cargo and leaving; what the box has no
 * record of (`boxLacking`: a container number, a seal, the VGM) holds leaving only.
 */
export function goAheadHolds(sailing: { stage?: string | null }, next: SailingStage, context: { screeningHits?: number; unscreened?: number; dangerousUnnamed?: number; boxLacking?: string }): string[] {
  const goesAhead = isLeaving(sailing, next) || (stageOf(sailing) === "open" && next === "closed");
  if (!goesAhead) return [];
  return [
    (context.screeningHits ?? 0) > 0 ? partiesMatchedWords(context.screeningHits!) : "",
    (context.unscreened ?? 0) > 0 ? partiesUnscreenedWords(context.unscreened!) : "",
    (context.dangerousUnnamed ?? 0) > 0 ? dangerousUnnamedWords(context.dangerousUnnamed!) : "",
    isLeaving(sailing, next) && context.boxLacking ? `The box has no record of ${context.boxLacking}` : "",
  ].filter(Boolean);
}

export function stagePick(sailing: { stage?: string | null }, next: SailingStage, context: { unmarked: number; isManager: boolean; screeningHits?: number; unscreened?: number; dangerousUnnamed?: number }): StagePick {
  const now = stageOf(sailing);
  const back = SAILING_STAGES.indexOf(next) < SAILING_STAGES.indexOf(now);
  if (stageHasLeft(sailing) && back && !context.isManager) return { kind: "denied", why: `This sailing is set to ${SAILING_STAGE_LABEL[now]}: only managers and admins set it back.` };
  // What the box lacks is read only once the dialog is open: the server judges it, and the dialog says it.
  const holds = goAheadHolds(sailing, next, context);
  if (holds.length > 0) {
    if (!context.isManager) return { kind: "denied", why: `${holds.join("; ")}: only a manager sets it to ${SAILING_STAGE_LABEL[next]}, with the reason.` };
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
 * The tick about the houses to take off, in words: what they are and what unticked does. A Short-shipped one keeps its
 * own dates on the Master Job and holds nothing back (owner's decision, 29 Dec 2026); one on another sailing would get
 * the Master Job's ATD, so the ATD is not written while it stays.
 */
export function takeOffWords(houses: readonly { jobNumber: string; place: string; sailing?: string }[], mczNumber: string): { line: string; tick: string } {
  const others = houses.filter((h) => h.place !== "short_shipped");
  const behind = houses.filter((h) => h.place === "short_shipped");
  const list = (some: readonly { jobNumber: string }[]) => some.map((h) => h.jobNumber).join(", ");
  const them = houses.length === 1 ? "it" : "them";
  const kept = behind.length === 1 ? "it keeps its own dates" : "they keep their own dates";
  const why =
    others.length === 0
      ? `Short-shipped, ${kept} on the Master Job too.`
      : `Through the Master Job ${behind.length > 0 ? list(others) : houses.length === 1 ? "it" : "they"} would get its ATD.${behind.length > 0 ? ` Short-shipped, ${list(behind)} ${behind.length === 1 ? "keeps its" : "keep their"} own dates.` : ""}`;
  return {
    line: `On Master Job ${mczNumber}, not sailing in this box: ${houses.map((h) => `${h.jobNumber} (${notSailedWords(h)})`).join(", ")}. ${why}`,
    tick: `Take ${them} off the Master Job first - ${others.length === 0 ? `unticked, ${them === "it" ? "it stays" : "they stay"} on it` : "unticked, the Master Job's ATD is not written"}`,
  };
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

/** The answers Departed's dialog offers about the houses on the Master Job but on no sailing (Review R1-M2; second review, Minors 2 and 3), in words. */
export function offSailingWords(houses: readonly { jobNumber: string }[], mczNumber: string): {
  question: string;
  choices: { value: OffSailingAnswer; label: string }[];
  leaveOnNote: string;
  someOnly: string | null;
} {
  const one = houses.length === 1;
  const [it, they] = one ? ["it", "it"] : ["them", "they"];
  return {
    question: `On Master Job ${mczNumber} but on no sailing: ${houses.map((h) => h.jobNumber).join(", ")}. Did ${they} sail in this box?`,
    choices: [
      { value: "sailed", label: "Yes, in this box" },
      { value: "take_off", label: `No — take ${it} off the Master Job first` },
      { value: "leave_on", label: `Leave ${it} on the Master Job` },
    ],
    leaveOnNote: "The Master Job's ATD is then not written: none of its houses gets it. The loaded shipments in no Master Job still do.",
    // One answer is for all of them: a part answer is given on the Master Job's page.
    someOnly: one ? null : "If only some did, choose Not yet and take the others off on the Master Job's page.",
  };
}

/** What the person chose in Departed's dialog (Test Council S1-01, S1-02; Review R1-M2). */
export interface DepartureChoices {
  /** The day typed, "" when the field was emptied; null for the one the dialog offers (departureDayOf). */
  atd: string | null;
  writeAtd: boolean;
  /** Replace the ATDs already recorded that differ from the day. */
  replace: boolean;
  /** "Take them off the Master Job first", for the short-shipped houses and those on another sailing. */
  takeOff: boolean;
  /** The answer about the houses on no sailing, kept with the houses it was given for. */
  answerGiven: OffSailingGiven | null;
}

/** What Departed's dialog reads of what the step would write: the API's SailingDeparture. */
export interface DepartureRead {
  masterJob: { mczNumber: string; actualDeparture: string | null } | null;
  notSailed: readonly { shipmentId: string; jobNumber: string; place: string; sailing?: string }[];
  recorded: readonly { shipmentId: string; jobNumber: string; actualDeparture: string }[];
  differing?: readonly DifferingAtd[];
  notYours: readonly string[];
  cancelledOnMasterJob?: readonly string[];
}

/**
 * Departed's dialog worked out from the box's marks (`rows`), its read of what the step would write and the person's
 * choices: the day it left, the houses it asks about with the answer that still holds for them, and what Set sends -
 * exactly the houses the dialog shows (Review R1-M2) - with the preview it asks for the same day, ticks and houses
 * (R1-m10). An ATD is replaced only while it is written; there is no preview while it is not, or before the day is a
 * whole date.
 */
export function departurePlan(
  read: { sailing: { departureDate?: string | null }; rows: readonly (MarkedRow & { shipmentId: string })[]; departure: DepartureRead | null; today: string },
  choices: DepartureChoices,
) {
  const unmarked = unmarkedCount(read.rows);
  // The dialog's "the rest was loaded": the unmarked ones are marked Loaded in the same step.
  const restLoaded = unmarked > 0;
  const loaded = read.rows.filter((r) => r.counted && loadStateOf(r) === "loaded").map((r) => r.shipmentId);
  const day = choices.atd ?? departureDayOf(read.sailing, read.departure, read.today, loaded);
  const asks = departureAsks(notSailingWith(read.departure?.notSailed ?? [], restLoaded));
  const offSailing = offSailingAnswerFor(choices.answerGiven, asks.offSailing);
  const ids = departureIds(asks, { writeAtd: choices.writeAtd, takeOff: choices.takeOff, offSailing });
  const replaceAtd = choices.writeAtd && choices.replace;
  return {
    day,
    dayTyped: choices.atd !== null,
    unmarked,
    restLoaded,
    asks,
    offSailing,
    ids,
    send: { markLoaded: restLoaded, unmarked, actualDeparture: day, writeAtd: choices.writeAtd, replaceAtd, ...ids },
    preview: choices.writeAtd && /^\d{4}-\d{2}-\d{2}$/.test(day) ? { actualDeparture: day, markLoaded: restLoaded, replaceAtd, ...ids } : null,
    // While the ATD is to be written, the houses on no sailing are answered for first (Review R1-M2).
    unanswered: choices.writeAtd && asks.offSailing.length > 0 && !!read.departure?.masterJob && offSailing === null,
    // The houses Set would take off the Master Job, by job number: the red warning offers to leave them on instead (second review, Minor 2).
    takenOff: [...asks.toTakeOff, ...asks.offSailing].filter((h) => ids.leaveMasterJobIds.includes(h.shipmentId)).map((h) => h.jobNumber),
    // Of them, the Short-shipped ones: left on, they keep their own dates and the Master Job's ATD is still written.
    keepOwnDays: asks.toTakeOff.filter((h) => h.place === "short_shipped").map((h) => h.jobNumber),
  };
}
export type DeparturePlan = ReturnType<typeof departurePlan>;

/**
 * What Departed's dialog warns of, as the server weighs the day and choices (`weighed`, the preview; Review R1-m1,
 * R1-m10): the ATDs that differ - worked out from the dialog's own read when an older API names none - and the houses
 * the person may not change, never a manager's. Set waits while the box's marks are read, as the count it confirms is
 * theirs; and, while the ATD is written, while the preview is read or a house on no sailing is not answered for. Until
 * the dialog's own read is there (`departure` null: being read, or failed) it waits too, as the day offered may not be the
 * one recorded - but for a day typed by hand with the ATD not written, which needs nothing of it.
 */
export function departureChecks(
  plan: DeparturePlan,
  read: { departure: DepartureRead | null; weighed: DepartureRead | null; isManager: boolean; marksReading: boolean; reading: boolean },
): { differing: readonly DifferingAtd[]; notYoursLine: string | null; setWaits: boolean } {
  const cancelled = read.weighed?.cancelledOnMasterJob ?? read.departure?.cancelledOnMasterJob ?? [];
  return {
    // With no day nothing differs from it yet.
    differing: plan.day ? (read.weighed?.differing ?? differingAtds(read.departure, plan.day)) : [],
    notYoursLine: read.isManager ? null : notYoursWords(read.weighed?.notYours ?? [], { cancelled, takenOff: plan.takenOff, keepOwnDays: plan.keepOwnDays }),
    setWaits: read.marksReading || (!read.departure && (plan.send.writeAtd || !plan.dayTyped)) || (plan.send.writeAtd && (read.reading || plan.unanswered)),
  };
}

/**
 * What a manager's set-back would clear of the ATD (Test Council S1-08): the Master Job and the shipments that carry the
 * sailing's departure date (`toClear`). A Short-shipped house on the Master Job keeps its own dates, so its ATD is not
 * cleared with it: said (`kept`), to clear by hand. Set waits until that is read, as a set-back clears nothing unsaid;
 * `failed`: it could not be read. A sailing with no departure date has nothing to clear or to read.
 */
export function setBackAtd(read: { departureDate?: string | null; departure: DepartureRead | null; reading: boolean; failed: boolean }): { toClear: string[]; kept: string | null; line: string | null; failed: boolean; setWaits: boolean } {
  const none = "No shipment carries the sailing's departure date as its actual departure.";
  if (!read.departureDate) return { toClear: [], kept: null, line: none, failed: false, setWaits: false };
  if (read.reading) return { toClear: [], kept: null, line: "Reading what the Master Job and the shipments carry…", failed: false, setWaits: true };
  if (read.failed || !read.departure) return { toClear: [], kept: null, line: null, failed: true, setWaits: true };
  const { masterJob, recorded, notSailed } = read.departure;
  const ownDays = new Set(notSailed.filter((h) => h.place === "short_shipped").map((h) => h.shipmentId));
  const carrying = recorded.filter((r) => r.actualDeparture === read.departureDate);
  const behind = carrying.filter((r) => ownDays.has(r.shipmentId)).map((r) => r.jobNumber);
  const toClear = [...(masterJob?.actualDeparture === read.departureDate ? [`Master Job ${masterJob.mczNumber}`] : []), ...carrying.filter((r) => !ownDays.has(r.shipmentId)).map((r) => r.jobNumber)];
  const one = behind.length === 1;
  return {
    toClear,
    kept: behind.length > 0 ? `${behind.join(", ")}: Short-shipped, ${one ? "it keeps its" : "they keep their"} own dates on the Master Job. Clear the actual departure on the shipment${one ? "" : "s"} yourself if it is wrong.` : null,
    line: toClear.length > 0 || behind.length > 0 ? null : none,
    failed: false,
    setWaits: false,
  };
}

/**
 * What Departed's dialog says of the box's marks (Owl Council 2, L1; Test Council S1-12): how many are not marked yet,
 * and the count of each - once the box is read (`rows`). Before that, or when it could not be read, nothing is known of
 * them: never "every shipment is marked" or "0 not marked" then. The server counts them again when the stage is set.
 */
export function departureMarksWords(rows: readonly MarkedRow[] | null, failed: boolean): { subtitle: string; now: string | null } {
  if (!rows) return { subtitle: failed ? "The box's marks could not be read: the server checks them when the stage is set." : "Reading the box's marks…", now: null };
  const counts = markCounts(rows);
  const unmarked = unmarkedCount(rows);
  if (!rows.some((r) => r.counted)) return { subtitle: "No shipment is in the box.", now: null };
  return {
    subtitle: unmarked > 0 ? `${unmarked === 1 ? "1 shipment is" : `${unmarked} shipments are`} not marked Loaded or Short-shipped yet.` : "Every shipment is marked Loaded or Short-shipped.",
    now: `Now: ${counts.loaded} loaded · ${counts.short_shipped} short-shipped · ${unmarked} not marked.`,
  };
}

/**
 * Whether marking shipments Short-shipped asks first whether to take them off the sailing's Master Job (Test Council
 * S1-01): when one of them is on it - and while the Master Job's read has not answered, when nobody knows they are not.
 * Marked unasked, a house on it after all would keep the box's ATD, Master B/L and dates and its share of the costs.
 */
export const shortShippedAsks = (masterJob: { answered: boolean; onMasterJob: boolean }): boolean => !masterJob.answered || masterJob.onMasterJob;

/**
 * What the Short-shipped dialog says (Test Council S1-01, Review R1-M1): on which Master Job they are - or, while its read
 * has not answered (`masterJob` null), that they may be on it - and what taking them off takes back. Taking off one that
 * was not on it changes nothing. `on`: how many of how many are on it, said when only some are.
 */
export function shortShippedWords(o: { several: boolean; masterJob: string | null; failed: boolean; on?: { count: number; of: number } }): { subtitle: string; tick: string; hint: string } {
  const [it, they, its, isOn] = o.several ? ["them", "they", "their", "they are"] : ["it", "it", "its", "it is"];
  return {
    subtitle:
      o.masterJob === null
        ? `The sailing's Master Job ${o.failed ? "could not be read" : "is still being read"}: ${they} may be on it.`
        : `${o.several && o.on && o.on.count < o.on.of ? `${o.on.count} of the ${o.on.of} ${o.on.count === 1 ? "is" : "are"}` : o.several ? "They are" : "It is"} on the sailing's Master Job ${o.masterJob}.`,
    tick: `Take ${it} off this sailing's Master Job`,
    hint: `Left behind, ${they} did not sail in this box. Taking ${it} off the Master Job takes back what the box gave ${it} - ${its} departure (ATD) too, and the box's vessel, dates, container and Master B/L where they are still the box's - and ${its} share of its costs. Unticked, ${isOn} left on the Master Job with ${its} own vessel and dates, and ${o.several ? "take" : "takes"} no share of its costs once the split is processed again.`,
  };
}

/**
 * The red warning of Departed's dialog: the shipments writing the ATD would change that the person may not (Review
 * R1-m10), and the ways out. A cancelled house still on the Master Job is named as such - its save writes it - with how
 * it comes off (second review, Minor 4); one the dialog would take off can be left on instead, the Master Job's ATD then
 * unwritten and the rest written (Minor 2). Null when there is none.
 */
export function notYoursWords(notYours: readonly string[], context: { cancelled: readonly string[]; takenOff: readonly string[]; keepOwnDays?: readonly string[] }): string | null {
  if (notYours.length === 0) return null;
  const cancelled = notYours.filter((j) => context.cancelled.includes(j));
  const wouldLeave = notYours.filter((j) => context.takenOff.includes(j) && !cancelled.includes(j));
  const behind = wouldLeave.filter((j) => context.keepOwnDays?.includes(j));
  const takenOff = wouldLeave.filter((j) => !behind.includes(j));
  const listed = notYours.map((j) => (cancelled.includes(j) ? `${j} (cancelled, still on the Master Job)` : j)).join(", ");
  const list = (jobs: readonly string[]) => (jobs.length <= 1 ? (jobs[0] ?? "") : `${jobs.slice(0, -1).join(", ")} and ${jobs.at(-1)}`);
  return [
    `Only their Handled By or Holiday Cover, or a manager, can change ${listed}: writing the ATD would be refused.`,
    ...(cancelled.length > 0 ? [`${cancelled.length === 1 ? "A cancelled one comes" : "Cancelled ones come"} off on the Master Job's page, or by ${cancelled.length === 1 ? "its" : "their"} Person in Charge.`] : []),
    ...(behind.length > 0 ? [`Leave ${list(behind)} on the Master Job instead: short-shipped, ${behind.length === 1 ? "it keeps its" : "they keep their"} own dates there.`] : []),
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

/**
 * What a link did, for the message after it, and - `notes` - what could not be written with it (an ATD refused by its
 * own rule, another Master Job's), each a sentence that stays to be read as a move's do (Review R1-m5).
 */
export const linkWords = (answer: { notes?: readonly string[]; filled?: number }, linked: number, toName: string): { done: string; notes: string[] } => ({
  done: `Linked ${linked === 1 ? "1 shipment" : `${linked} shipments`} to ${toName}${filledWords(answer.filled)}`,
  notes: [...(answer.notes ?? [])],
});

/** Which of the ticked shipments "Mark as" marks: a cancelled one carries no mark, as its own row says, so it is left out and named. */
export function markTargets(ticked: readonly string[], linked: readonly { id: string; jobNumber: string; status?: string | null }[]): { ids: string[]; leftOut: string | null } {
  const cancelled = linked.filter((s) => ticked.includes(s.id) && s.status === CANCELLED_STATUS);
  const jobs = cancelled.map((s) => s.jobNumber).join(", ");
  return {
    ids: ticked.filter((id) => !cancelled.some((s) => s.id === id)),
    leftOut: cancelled.length === 0 ? null : `${jobs} ${cancelled.length === 1 ? "is cancelled and was" : "are cancelled and were"} not marked.`,
  };
}

/** What a mark did (Owl Council 2, L1): what was marked, how many came off the Master Job with it (Test Council S1-01), and what could not be done. */
export const markWords = (answer: { leftMasterJob?: number; notes?: readonly string[] }, state: LoadState, what: string): { done: string; notes: string[] } => ({
  done: `${what} marked ${LOAD_STATE_LABEL[state]}${answer.leftMasterJob ? ` · ${answer.leftMasterJob} taken off the Master Job` : ""}`,
  notes: [...(answer.notes ?? [])],
});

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
