// A Co-Loading service's sailings: the vessel a service's cargo goes on, made with "Create new
// sailing" on the service's page. For an import whose vessel is not known yet, the Vessel is the week
// it sails ("WEEK 44"), and then the Voyage may be left out. Pure, so it is tested without the database.

import { isRealYmd } from "../../../lib/businessDate";
import { sailingDetailChanges } from "./coLoadingBoxCosts";
import { isCancelledStatus } from "./fieldDefaults";

/**
 * The container types a sailing takes: twins of the web's CONTAINER_TYPES (lib/cargo), size by size,
 * as a quote's and a shipment's containers are picked.
 */
export const SAILING_CONTAINER_TYPES = [
  "20' DC",
  "20' RF",
  "20' OT",
  "20' HOT",
  "20' FR",
  "40' DC",
  "40' HC",
  "40' HRF",
  "40' OT",
  "40' HOT",
  "40' FR",
  "40' HFR",
  "45' HQ",
] as const;

export const VESSEL_MAX = 100;
export const VOYAGE_MAX = 40;

// "WEEK 44", "week44", "Wk 44", "W44": a sailing week (1 to 53), written in any of these ways.
const WEEK = /^(?:week|wk|w)\.?\s*(\d{1,2})$/i;

/** The week a Vessel names, "WEEK 44", or null when it names a vessel. */
export function sailingWeek(vessel: string): string | null {
  const m = WEEK.exec(vessel.trim());
  if (!m) return null;
  const week = Number(m[1]);
  return week >= 1 && week <= 53 ? `WEEK ${week}` : null;
}

/** What a new sailing is made from, as typed in the form. */
export interface SailingInput {
  vessel: string;
  voyage?: string;
  pol: string;
  pod: string;
  hub: string;
  containerType: string;
  /** How many containers of that type it has; 1 when left out. */
  containerCount?: number;
  /** The day cargo must be in by, YYYY-MM-DD; none when left out. */
  cutoffDate?: string | null;
  /** Its hour, "HH:MM"; "" or left out for the whole day. */
  cutoffTime?: string;
  /** The day the documents must be in by, and its hour; none when left out. */
  docsCutoffDate?: string | null;
  docsCutoffTime?: string;
  /** The day it leaves, YYYY-MM-DD; none when left out. */
  departureDate?: string | null;
}

/** A sailing as it is saved: every field trimmed, a week written "WEEK 44", one container, no cut-off and no departure date unless given. */
export type SailingValues = Required<Omit<SailingInput, "cutoffDate" | "docsCutoffDate" | "departureDate">> & { cutoffDate: string | null; docsCutoffDate: string | null; departureDate: string | null };

/** A box as a handling agent proposes it: its cut-off is a day alone; the hour and the documents cut-off are ours to add on the sailing. */
export type ProposedBoxValues = Omit<SailingValues, "cutoffTime" | "docsCutoffDate" | "docsCutoffTime">;

const tidy = (s: string | undefined) => (s ?? "").trim().replace(/\s+/g, " ");

/** A sailing's own facts: what it is called, where it goes and the kind of box it is. */
export interface SailingFacts {
  vessel: string;
  voyage: string;
  pol: string;
  pod: string;
  hub: string;
  containerType: string;
}

/** The facts as they are saved (trimmed, a week written "WEEK 44"), or what is wrong with them, in words for the form. */
export function checkSailingFacts(input: Partial<SailingFacts>): { facts: SailingFacts } | { error: string } {
  const typed = tidy(input.vessel);
  if (!typed) return { error: "Give the vessel, or the week it sails (WEEK 44)." };
  if (typed.length > VESSEL_MAX) return { error: `The vessel can be at most ${VESSEL_MAX} characters.` };
  const week = sailingWeek(typed);
  // "WEEK 54" is a week that does not exist, not the name of a vessel: say so instead of asking for a voyage.
  const wrongWeek = !week && WEEK.exec(typed);
  if (wrongWeek) return { error: `Week ${Number(wrongWeek[1])} does not exist: write a week from 1 to 53 (WEEK 44).` };
  const voyage = tidy(input.voyage);
  // A vessel not known yet has no voyage either: only a named vessel needs one.
  if (!week && !voyage) return { error: "Give the voyage, or write the week in Vessel (WEEK 44) while the vessel is not known." };
  if (voyage.length > VOYAGE_MAX) return { error: `The voyage can be at most ${VOYAGE_MAX} characters.` };
  const pol = tidy(input.pol);
  if (!pol) return { error: "Give the Port of Loading." };
  const pod = tidy(input.pod);
  if (!pod) return { error: "Give the Port of Discharge." };
  const hub = tidy(input.hub);
  if (!hub) return { error: "Give the HUB." };
  const containerType = tidy(input.containerType);
  if (!(SAILING_CONTAINER_TYPES as readonly string[]).includes(containerType)) return { error: "Pick the container type." };
  return { facts: { vessel: week ?? typed, voyage, pol, pod, hub, containerType } };
}

/** The values to save, or what is wrong with the input, in words for the form. `today` is YYYY-MM-DD. */
export function checkSailingInput(input: SailingInput, today: string): { values: SailingValues } | { error: string } {
  const checked = checkSailingFacts(input);
  if ("error" in checked) return checked;
  const details = { containerCount: input.containerCount ?? 1, cutoffDate: input.cutoffDate || null, cutoffTime: input.cutoffTime ?? "", docsCutoffDate: input.docsCutoffDate || null, docsCutoffTime: input.docsCutoffTime ?? "", departureDate: input.departureDate || null };
  const wrong = sailingDetailsProblem(details, today);
  if (wrong) return { error: wrong };
  return { values: { ...checked.facts, ...details } };
}

// ─── What may be changed on a sailing later: all of it (Council Outlay 14, A2) ───

/**
 * Where a sailing stands, set by hand, in order (Council Outlay 14, C3). "closed" is closed for
 * cargo: from it on, a shipment is linked only with a reason.
 */
export const SAILING_STAGES = ["open", "closed", "departed", "arrived", "devanned"] as const;
export type SailingStage = (typeof SAILING_STAGES)[number];
export const SAILING_STAGE_LABEL: Record<SailingStage, string> = { open: "Open", closed: "Closed for cargo", departed: "Departed", arrived: "Arrived", devanned: "Devanned" };
export const isSailingStage = (stage: unknown): stage is SailingStage => typeof stage === "string" && (SAILING_STAGES as readonly string[]).includes(stage);
/** The sailing has left: its stage says so, whatever its departure date. */
export const stageHasLeft = (stage: string): boolean => stage === "departed" || stage === "arrived" || stage === "devanned";
/**
 * It is late: not set to Departed though its departure date - without one, its cut-off - is before `today` (YYYY-MM-DD).
 * Late by its cut-off it has not left. The web marks it the same (co-loading/_lib/sailings stageBehind).
 */
export const sailingLate = (s: { stage: string; departureDate: string | null; cutoffDate: string | null }, today: string): boolean => {
  const due = s.departureDate ?? s.cutoffDate;
  return !stageHasLeft(s.stage) && due !== null && due < today;
};
/** A moment in Prague: its day, YYYY-MM-DD, and its time, "HH:MM". */
export interface Moment {
  day: string;
  time: string;
}
/** Cargo had to be in by now: the cut-off's day is over, or its hour has come where it has one. */
export const cutoffPassed = (s: { cutoffDate: string | null; cutoffTime?: string }, now: Moment): boolean =>
  s.cutoffDate !== null && (s.cutoffDate < now.day || (s.cutoffDate === now.day && !!s.cutoffTime && s.cutoffTime <= now.time));
/** Still Open and past its cut-off (Council Outlay 19, K12): it counts as closed for linking. Its stage stays a person's to change. */
export const closedByCutoff = (s: { stage: string; cutoffDate: string | null; cutoffTime?: string }, now: Moment): boolean => s.stage === "open" && cutoffPassed(s, now);
/** Whether a shipment linked to it now keeps the reason why it still goes on it. */
export const linkAsksReason = (s: { stage: string; cutoffDate: string | null; cutoffTime?: string }, now: Moment): boolean => s.stage !== "open" || cutoffPassed(s, now);
export const LINK_REASON_MAX = 300;

/**
 * A stage change as the record of changes keeps it; null when the stage is the one it has; an error
 * for a stage that is none. `note`: what the change carries with it in the record - a manager's
 * reason to go ahead with a screening match aboard (Test Council S2-Q2) - after the stage's name.
 */
export function stageChange(now: string, next: unknown, note = ""): { change: SailingChangeNote | null } | { error: string } {
  if (!isSailingStage(next)) return { error: "Pick the stage: Open, Closed for cargo, Departed, Arrived or Devanned." };
  if (next === now) return { change: null };
  return { change: { kind: "stage", oldAmount: null, newAmount: null, oldNote: isSailingStage(now) ? SAILING_STAGE_LABEL[now] : now, newNote: note.trim() ? `${SAILING_STAGE_LABEL[next]} · ${note.trim()}` : SAILING_STAGE_LABEL[next] } };
}

/**
 * Why shipments cannot be linked to a sailing at this stage with this reason, or null: an open
 * sailing takes them without one; from "Closed for cargo" on, and once an Open one is past its
 * cut-off (`byCutoff`), the reason is asked.
 */
export function linkReasonRefusal(stage: string, reason: string | undefined, byCutoff = false): string | null {
  const text = (reason ?? "").trim();
  if (text.length > LINK_REASON_MAX) return `Keep the reason to ${LINK_REASON_MAX} characters.`;
  if (stage !== "open" && !text) return `This sailing is ${(isSailingStage(stage) ? SAILING_STAGE_LABEL[stage] : stage).toLowerCase()}: say why the shipment still goes on it.`;
  if (byCutoff && !text) return "The cut-off of this sailing has passed: say why the shipment still goes on it.";
  return null;
}

export const CONTAINER_COUNT_MAX = 20;
export const MOVE_REASON_MAX = 300;
/** The most shipments linked in one go: what the Link shipments dialog can tick, and what the API takes (MaxLen). */
export const LINK_AT_ONCE_MAX = 200;

/** What "Edit sailing" changes. */
export interface SailingDetails {
  containerCount: number;
  /** YYYY-MM-DD, or null for none. */
  cutoffDate: string | null;
  /** "HH:MM", or "" for the whole day; left out, it stays with its day and goes when the day is changed. */
  cutoffTime?: string;
  /** YYYY-MM-DD, or null for none; left out, it stays as it is, and so does its hour. */
  docsCutoffDate?: string | null;
  docsCutoffTime?: string;
  /** YYYY-MM-DD, or null for none; left out, it stays as it is. */
  departureDate?: string | null;
  /** The sailing's own facts: each one left out stays as it is. */
  vessel?: string;
  voyage?: string;
  pol?: string;
  pod?: string;
  hub?: string;
  containerType?: string;
}

/** A sailing as "Edit sailing" finds it; its stage, where known, decides who moves its departure date. */
export type SailingStored = SailingFacts & { containerCount: number; cutoffDate: string | null; cutoffTime?: string; docsCutoffDate?: string | null; docsCutoffTime?: string; departureDate: string | null; stage?: string };

/** A sailing's two cut-offs: the cargo's into the hub, and the documents'. */
export interface Cutoffs {
  cutoffDate: string | null;
  cutoffTime: string;
  docsCutoffDate: string | null;
  docsCutoffTime: string;
}

/** The cut-offs these details leave the sailing with. A page opened before the hour was there sends only the day: the hour stays with its own day. */
export function cutoffsOf(d: Pick<SailingDetails, "cutoffDate" | "cutoffTime" | "docsCutoffDate" | "docsCutoffTime">, stored: Partial<Cutoffs> | null = null): Cutoffs {
  const docsCutoffDate = d.docsCutoffDate === undefined ? (stored?.docsCutoffDate ?? null) : d.docsCutoffDate;
  const hour = (given: string | undefined, day: string | null, was: string | null | undefined, held: string | undefined) => given ?? (day !== null && day === was ? (held ?? "") : "");
  return {
    cutoffDate: d.cutoffDate,
    cutoffTime: hour(d.cutoffTime, d.cutoffDate, stored?.cutoffDate, stored?.cutoffTime),
    docsCutoffDate,
    docsCutoffTime: hour(d.docsCutoffTime, docsCutoffDate, stored?.docsCutoffDate, stored?.docsCutoffTime),
  };
}

/** A cut-off as the record of changes keeps it: "2026-12-20 14:00", without an hour the day alone, "" for none. */
export const cutoffStamp = (day: string | null, time = ""): string => (day ? [day, time].filter(Boolean).join(" ") : "");
const stampParts = (stamp: string): { day: string; time: string } => ({ day: stamp.slice(0, 10), time: stamp.slice(11) });

/** One change of a sailing as the record of changes keeps it: numbers in the amounts, words and dates in the notes. */
export interface SailingChangeNote {
  kind: string;
  oldAmount: number | null;
  newAmount: number | null;
  oldNote: string;
  newNote: string;
}

const FACT_KINDS: readonly (readonly [keyof SailingFacts, string])[] = [
  ["vessel", "vessel"],
  ["voyage", "voyage"],
  ["pol", "pol"],
  ["pod", "pod"],
  ["hub", "hub"],
  ["containerType", "container_type"],
];

/**
 * What "Edit sailing" changed besides the number of containers and the departure date: the vessel,
 * the voyage, the ports, the HUB, the container type and the two cut-offs, old and new in the notes.
 */
export function sailingFactChanges(before: SailingStored, facts: SailingFacts, cutoffs: Cutoffs): SailingChangeNote[] {
  const out: SailingChangeNote[] = [];
  for (const [field, kind] of FACT_KINDS) if (facts[field] !== before[field]) out.push({ kind, oldAmount: null, newAmount: null, oldNote: before[field], newNote: facts[field] });
  for (const [kind, was, now] of [
    ["cutoff", cutoffStamp(before.cutoffDate, before.cutoffTime), cutoffStamp(cutoffs.cutoffDate, cutoffs.cutoffTime)],
    ["docs_cutoff", cutoffStamp(before.docsCutoffDate ?? null, before.docsCutoffTime), cutoffStamp(cutoffs.docsCutoffDate, cutoffs.docsCutoffTime)],
  ] as const)
    if (was !== now) out.push({ kind, oldAmount: null, newAmount: null, oldNote: was, newNote: now });
  return out;
}

/** More than two years before or after today (both YYYY-MM-DD). */
const farFrom = (day: string, today: string) => Math.abs(Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) > 2 * 366 * 86_400_000;
// A day that does not exist (31 February) is no date either: Date.parse would roll it into March, and the database refuse it.
const notADay = (day: string) => !isRealYmd(day);
const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Why these details cannot be saved, in words for the form; null when they can. `today` is
 * YYYY-MM-DD. `stored` is the sailing as it is, null for a new one: a departure date left out stays
 * the stored one, so the cut-off is checked against that too.
 */
export function sailingDetailsProblem(d: SailingDetails, today: string, stored: ({ departureDate: string | null; stage?: string } & Partial<Cutoffs>) | null = null): string | null {
  if (!Number.isInteger(d.containerCount) || d.containerCount < 1 || d.containerCount > CONTAINER_COUNT_MAX) return `Give the number of containers, from 1 to ${CONTAINER_COUNT_MAX}.`;
  if (d.cutoffDate !== null && notADay(d.cutoffDate)) return "The cut-off is not a date.";
  if (d.departureDate != null && notADay(d.departureDate)) return "The departure date is not a date.";
  const storedDeparture = stored?.departureDate ?? null;
  const departure = d.departureDate === undefined ? storedDeparture : d.departureDate;
  // A slip of the year (2025 for 2026) would value the box costs at an old rate, as if final. Only a
  // date being typed can slip: a sailing that left long ago keeps its date and stays editable.
  if (d.departureDate != null && d.departureDate !== storedDeparture && farFrom(d.departureDate, today)) return "The departure date is more than two years from today: check the year.";
  if (d.cutoffDate !== null && departure !== null && d.cutoffDate > departure) return "The cut-off cannot be after the departure date.";
  // The same slip in the cut-off. One beside the departure of a sailing that left long ago is right.
  if (d.cutoffDate !== null && d.cutoffDate !== (stored?.cutoffDate ?? null) && farFrom(d.cutoffDate, today) && (departure === null || farFrom(d.cutoffDate, departure)))
    return "The cut-off is more than two years from today: check the year.";
  const cut = cutoffsOf(d, stored);
  for (const [name, day, time] of [
    ["cut-off", cut.cutoffDate, cut.cutoffTime],
    ["documents cut-off", cut.docsCutoffDate, cut.docsCutoffTime],
  ] as const) {
    if (time && !HH_MM.test(time)) return `The hour of the ${name} is not a time: write it as 14:00.`;
    if (time && day === null) return `Give the day of the ${name} too, or clear its hour.`;
  }
  const docs = cut.docsCutoffDate;
  if (docs === null) return null;
  if (notADay(docs)) return "The documents cut-off is not a date.";
  const docsTyped = docs !== (stored?.docsCutoffDate ?? null);
  // A sailing that left sooner than planned keeps the documents day it had: only a day being typed is judged then.
  const planned = departure !== storedDeparture && !(stored?.stage !== undefined && stageHasLeft(stored.stage));
  if (departure !== null && docs > departure && (docsTyped || planned)) return "The documents cut-off cannot be after the departure date.";
  if (docsTyped && farFrom(docs, today) && (departure === null || farFrom(docs, departure))) return "The documents cut-off is more than two years from today: check the year.";
  return null;
}

/**
 * The cut-off a sailing gets as it leaves on `departure` (YYYY-MM-DD): that day, when its cut-off
 * was after it - the cut-off is never after the departure date - and null when it stays as it is.
 */
export function cutoffOnLeaving(cutoffDate: string | null, departure: string): string | null {
  return cutoffDate !== null && cutoffDate > departure ? departure : null;
}

// A stage change is recorded by the stage's label, a reason after it ("Departed · ...", stageChange).
const leftAs = (note: string): boolean => SAILING_STAGES.some((s) => stageHasLeft(s) && SAILING_STAGE_LABEL[s] === note.split(" · ")[0]);

/**
 * The planned departure date and cut-off a sailing that left gets again when it is set back: those its leaving wrote over,
 * from its record of changes (`record`, newest first). They are recorded in the one turn with the stage, so at its moment.
 * A date changed by hand since stays, and so does a cut-off whose planned day would be after the departure date.
 */
export function datesBeforeLeaving(
  record: readonly { kind: string; oldNote: string; newNote: string; changedAt: Date }[],
  now: { departureDate: string | null; cutoffDate: string | null; cutoffTime?: string },
): { departureDate?: string | null; cutoffDate?: string | null; cutoffTime?: string } {
  const left = record.find((c) => c.kind === "stage" && leftAs(c.newNote) && !leftAs(c.oldNote));
  if (!left) return {};
  const moved = (kind: string, stored: string | null) => record.find((c) => c.kind === kind && c.changedAt.getTime() === left.changedAt.getTime() && c.newNote === (stored ?? ""));
  const out: { departureDate?: string | null; cutoffDate?: string | null; cutoffTime?: string } = {};
  const departure = moved("departure", now.departureDate);
  if (departure) out.departureDate = departure.oldNote || null;
  const cutoff = stampParts(moved("cutoff", cutoffStamp(now.cutoffDate, now.cutoffTime))?.oldNote ?? "");
  const sails = departure ? out.departureDate : now.departureDate;
  if (cutoff.day && !(sails && cutoff.day > sails)) Object.assign(out, { cutoffDate: cutoff.day, cutoffTime: cutoff.time });
  return out;
}

/** Why the departure date of a sailing that has left is not cleared. */
export const DEPARTURE_KEPT = "This sailing has left: its departure date is the day it left and cannot be cleared. Change it to another day instead.";

/** Why the departure date of a sailing that has left is not a day to come: it is the day it left. In the words of setting it to Departed (lib/coLoadingRoll). */
export const DEPARTURE_NOT_YET = "The actual departure cannot be after today.";

/**
 * Why taking containers off is not saved, or null: a colleague entered box costs of one of them after the dialog was
 * opened, so the dialog never said that they would no longer be counted. `shown`: the containers the dialog knew to have costs.
 */
export function costsNotShown(costed: readonly number[], shown: readonly number[], containerCount: number): string | null {
  const unseen = costed.filter((n) => n > containerCount && !shown.includes(n));
  if (unseen.length === 0) return null;
  const one = unseen.length === 1;
  return `Container${one ? "" : "s"} ${unseen.join(", ")} got box costs while this dialog was open. With ${one ? "it" : "them"} taken off, these costs are kept but no longer counted, so the profit rises. Nothing was saved: check the number of containers and save again.`;
}

/** What "Edit sailing" may do to a sailing: the facts to save and the changes it records. */
export type SailingEdit = { invalid: string } | { denied: string } | { changes: SailingChangeNote[]; facts: SailingFacts };

/**
 * "Edit sailing" judged on the sailing as it is when its row is locked: what is wrong with what was
 * typed, or who may not make the change, or the facts to save with every change, for the record.
 * The number of containers and the container type decide what a box holds, which its costs were
 * set for: once a container has box costs, only managers and admins change them (Council Review 7,
 * K13; Council Outlay 14, D3). `mayMoveCosts` says whether the editor is one of them. The vessel,
 * the voyage, the ports, the HUB and the cut-off stay anyone's - and so does the departure date
 * until the sailing has left (Owl Council 2, L5, D13): a vessel slips while the manager is away, and
 * a sailing left with a date that has passed helps nobody. Once its stage says it has left, the
 * date is the day it left - the day its box costs are valued at and the month it is accrued in -
 * and only managers and admins move it (Test Council S1-Q2 (b)). Moving it moves the day the box
 * costs are valued at; the change is recorded, and Earnings says to the managers that the date
 * moved after the costs were set. `costsShown`: the containers with box costs as the dialog showed them (costsNotShown);
 * null when the request did not say.
 */
export function sailingEdit(
  stored: SailingStored,
  details: SailingDetails,
  context: { today: string; costedContainers: readonly number[]; mayMoveCosts: boolean; costsShown?: readonly number[] | null },
): SailingEdit {
  const checked = checkSailingFacts({
    vessel: details.vessel ?? stored.vessel,
    voyage: details.voyage ?? stored.voyage,
    pol: details.pol ?? stored.pol,
    pod: details.pod ?? stored.pod,
    hub: details.hub ?? stored.hub,
    containerType: details.containerType ?? stored.containerType,
  });
  if ("error" in checked) return { invalid: checked.error };
  const problem = sailingDetailsProblem(details, context.today, stored);
  if (problem) return { invalid: problem };
  // Once it has left, its departure date is the day it left, which leaving required: it is moved, never cleared.
  if (details.departureDate === null && stored.departureDate !== null && stored.stage !== undefined && stageHasLeft(stored.stage))
    return { invalid: DEPARTURE_KEPT };
  const moving = sailingDetailChanges(stored, details);
  const typeChanged = checked.facts.containerType !== stored.containerType;
  const boxChanged = typeChanged || moving.some((c) => c.kind === "containers");
  if (boxChanged && !context.mayMoveCosts && context.costedContainers.length > 0)
    return { denied: "This sailing has box costs: only managers and admins change its container type or its number of containers." };
  if (stored.stage !== undefined && stageHasLeft(stored.stage) && !context.mayMoveCosts && moving.some((c) => c.kind === "departure"))
    return { denied: "This sailing has left: only managers and admins move its departure date, the day it left." };
  if (stored.stage !== undefined && stageHasLeft(stored.stage) && details.departureDate != null && details.departureDate !== stored.departureDate && details.departureDate > context.today)
    return { invalid: DEPARTURE_NOT_YET };
  const notShown = context.costsShown && details.containerCount < stored.containerCount ? costsNotShown(context.costedContainers, context.costsShown, details.containerCount) : null;
  if (notShown) return { invalid: notShown };
  return { changes: [...moving, ...sailingFactChanges(stored, checked.facts, cutoffsOf(details, stored))], facts: checked.facts };
}

/**
 * Why nothing is done to `what` ("This sailing", "This service") while agents' bookings wait on it - on a service their other requests and files too - or null: the agent
 * could no longer reach them, or they could no longer be accepted.
 */
export const bookingsWaitRefusal = (what: "This sailing" | "This service", waiting: number): string | null =>
  waiting > 0 ? `${what} has ${waiting} ${what === "This service" ? (waiting === 1 ? "request or file" : "requests or files") : waiting === 1 ? "booking" : "bookings"} of its handling agent waiting: accept or refuse ${waiting === 1 ? "it" : "them"} first.` : null;

/**
 * Why a sailing cannot be removed, or null when it can (Council Outlay 14, D4): one made by mistake
 * goes, by a manager or admin, while it holds no shipment, no Master Job and no box cost. Anything it
 * holds stays. `masterJob`: the MCZ number of its live Master Job; a deleted one holds nothing.
 * `cancelledShipments`: how many of `linkedShipments` are cancelled - the list of sailings does not count them, so
 * they are named.
 */
export function sailingRemovalRefusal(
  sailing: { linkedShipments: number; cancelledShipments?: number; costedContainers: readonly number[]; masterJob?: string | null; waitingBookings?: number },
  mayRemove: boolean,
): { denied: string } | { refused: string } | null {
  if (!mayRemove) return { denied: "Only managers and admins remove a sailing." };
  if (sailing.linkedShipments > 0) {
    const [linked, cancelled] = [sailing.linkedShipments, sailing.cancelledShipments ?? 0];
    const allCancelled = cancelled === linked;
    const what = `${linked} ${allCancelled ? "cancelled " : ""}${linked === 1 ? "shipment" : "shipments"}`;
    return { refused: `This sailing ${allCancelled ? "still " : ""}has ${what} linked${cancelled > 0 && !allCancelled ? ` (${cancelled} of them cancelled)` : ""}: move or remove ${linked === 1 ? "it" : "them"}${allCancelled ? " on Linked shipments" : ""} first.` };
  }
  const waits = bookingsWaitRefusal("This sailing", sailing.waitingBookings ?? 0);
  if (waits) return { refused: waits };
  if (sailing.masterJob) return { refused: `This sailing has the Master Job ${sailing.masterJob}: unlink it on Linked shipments first.` };
  if (sailing.costedContainers.length > 0) return { refused: "This sailing has box costs: clear them first." };
  return null;
}

/**
 * Why a shipment cannot be moved to this sailing, or null when it can: only to another sailing of
 * the same service still to come (Council Outlay 14, A1) - not one set to Departed or a later stage,
 * nor one whose departure date is before `today` (YYYY-MM-DD; the day itself still counts, as the
 * sailings to come are read) - with the reason it is left behind typed. `several`: more than one is moved.
 */
export function moveRefusal(
  from: { id: string; serviceId: string },
  to: { id: string; serviceId: string; stage: string; departureDate: string | null } | null,
  reason: string,
  today: string,
  several = false,
): string | null {
  if (!to) return "The sailing to move it to was not found.";
  if (to.id === from.id) return "Pick another sailing to move it to.";
  if (to.serviceId !== from.serviceId) return "A shipment moves only to another sailing of the same service.";
  if (stageHasLeft(to.stage))
    return `The sailing to move it to is set to ${isSailingStage(to.stage) ? SAILING_STAGE_LABEL[to.stage] : to.stage}: a shipment moves only to a sailing still to come.`;
  if (to.departureDate !== null && to.departureDate < today)
    return `The sailing to move it to left on ${to.departureDate.slice(8, 10)}.${to.departureDate.slice(5, 7)}.${to.departureDate.slice(0, 4)}: a shipment moves only to a sailing still to come.`;
  if (!reason.trim()) return `Say why the ${several ? "shipments are" : "shipment is"} moved.`;
  if (reason.trim().length > MOVE_REASON_MAX) return `The reason can be at most ${MOVE_REASON_MAX} characters.`;
  return null;
}

// ─── What kind of shipment a box is for ───

/** The mode of transport a box of a service of each mode takes. */
export const BOX_FREIGHT_MODE: Readonly<Record<string, string>> = { sea_lcl: "Sea Freight", sea_fcl: "Sea Freight", air: "Air Freight", rail: "Rail Freight", road: "Road Freight" };
/** The load types a consolidation box (sea_lcl) does not take. */
export const NOT_CONSOLIDATED: readonly string[] = ["Full Load", "Project Shipment"];

/** What a box of a service of each mode takes, for the refusal. */
const BOX_IS_FOR: Record<string, string> = {
  sea_lcl: "only Sea LCL shipments go on this sailing",
  sea_fcl: "only Sea Freight shipments go on this sailing",
  air: "only Air Freight shipments go on this sailing",
  rail: "only Rail Freight shipments go on this sailing",
  road: "only Road Freight shipments go on this sailing",
};

/**
 * The Trade Direction of a shipment that goes the other way than its service ("Export" in an import
 * box), or null: only an Import or Export shipment in an import or export box is judged - one
 * with none, or with another (Cross Trade, Domestic), is not. Both read trimmed and in any case.
 */
export function otherDirection(serviceDirection: string | null | undefined, tradeDirection: string | null | undefined): "Import" | "Export" | null {
  const mine = (tradeDirection ?? "").trim().toLowerCase();
  const box = (serviceDirection ?? "").trim().toLowerCase();
  if ((mine !== "import" && mine !== "export") || (box !== "import" && box !== "export") || mine === box) return null;
  return mine === "import" ? "Import" : "Export";
}

/**
 * Why a shipment is an odd one in a box of a service of this mode and direction, or null when it
 * belongs there: another mode of transport; an export shipment in an import box or the other way
 * round (otherDirection); or - in a consolidation box - a shipment with a container of its own (Full
 * Load) or a project shipment. Linking or moving such a shipment in is refused (Council Review 7,
 * K3); one that became odd after it was linked is remarked on.
 * Both are read trimmed and in any case, as a job number's letters (lib/jobNumber) and the list's mode
 * filter read them: a value typed before it was a list may differ in either.
 * The web holds the same rule (app/co-loading/_lib/boxUtilization.ts oddInBox), and so does the
 * list's filter in SQL (shipment.repository boxKindMatch).
 */
export function oddInBox(serviceMode: string, shipment: { freightMode: string; loadType: string; tradeDirection?: string | null }, serviceDirection: string | null | undefined): string | null {
  const same = (value: string, name: string) => value.trim().toLowerCase() === name.toLowerCase();
  const mode = shipment.freightMode.trim();
  const want = BOX_FREIGHT_MODE[serviceMode];
  if (want && mode && !same(mode, want)) return mode;
  const direction = otherDirection(serviceDirection, shipment.tradeDirection);
  if (direction) return direction;
  if (serviceMode === "sea_lcl") return NOT_CONSOLIDATED.find((load) => same(shipment.loadType, load)) ?? null;
  return null;
}

// ─── Linking shipments to a sailing (its box) ───

/** A shipment as linking it is judged: its reference, its Service Name and the sailing it is on, if any. */
export interface ShipmentToLink {
  jobNumber: string;
  serviceName: string;
  /** Its status: a cancelled one goes on no sailing. */
  status?: string;
  /** Its mode of transport and load type ("Sea Freight", "Full Load"): what kind of box it belongs in. */
  freightMode?: string;
  loadType?: string;
  /** Its Trade Direction ("Import", "Export"): an import box takes no export shipment, nor the other way round. */
  tradeDirection?: string;
  /** The sailing it is linked to now (its vessel and voyage), or null. */
  onSailing: { id: string; name: string } | null;
}

/**
 * Why a shipment cannot be linked to the sailing, or null when it can: only the service's own
 * shipments (its Service Name, trimmed and in any case), going the service's way (`serviceDirection`,
 * "import" or "export"), not a cancelled one (one cancelled once it is linked stays), and a shipment
 * is on one sailing at a time.
 */
export function linkRefusal(shipment: ShipmentToLink, serviceName: string, sailingId: string, serviceMode?: string, serviceDirection?: string): string | null {
  if (isCancelledStatus(shipment.status)) return `${shipment.jobNumber} is cancelled: a cancelled shipment does not go on a sailing.`;
  // Only the shipments the box is for go in (Council Review 7, K3): another mode of transport, an
  // export in an import box (or the other way round), or a full load or project shipment in a
  // consolidation box, is refused - its own freight is not the box's.
  const odd = serviceMode && shipment.freightMode !== undefined ? oddInBox(serviceMode, { freightMode: shipment.freightMode, loadType: shipment.loadType ?? "", tradeDirection: shipment.tradeDirection }, serviceDirection) : null;
  if (odd && serviceDirection && odd === otherDirection(serviceDirection, shipment.tradeDirection))
    return `${shipment.jobNumber} is an ${odd.toLowerCase()} shipment: only ${serviceDirection.trim().toLowerCase()} shipments go on this sailing.`;
  if (odd) return `${shipment.jobNumber} is ${odd}: ${BOX_IS_FOR[serviceMode!] ?? "this box is not for it"}.`;
  const own = serviceName.trim().toLowerCase();
  if (!own || shipment.serviceName.trim().toLowerCase() !== own) {
    return `${shipment.jobNumber} has the Service Name "${shipment.serviceName.trim() || "none"}": only ${serviceName.trim() || "the service's"} shipments go on this sailing.`;
  }
  if (shipment.onSailing?.id === sailingId) return `${shipment.jobNumber} is on this sailing already.`;
  if (shipment.onSailing) return `${shipment.jobNumber} is on ${shipment.onSailing.name}: remove it from there first.`;
  return null;
}

// ─── A sailing's facts on its shipments (Council Outlay 14, A3) ───

/** A linked shipment as its facts are compared with its sailing's. */
export interface ShipmentFacts {
  status: string;
  masterJobId: string | null;
  vessel: string;
  voyage: string;
  estimatedDeparture: string | null;
  /** Its ETA; left out, it is not compared. */
  estimatedArrival?: string | null;
  actualDeparture: string | null;
  pol: string;
  pod: string;
  /** Its mark in the box; left out, it counts as in it. */
  loadState?: string | null;
}

/** The shipment fields "Copy to linked shipments" writes. */
export type CopiedField = "vessel" | "voyage" | "estimatedDeparture" | "estimatedArrival";

/** One field the copy would change on a shipment: what it holds now and what the sailing gives. */
export interface FactChange {
  field: CopiedField;
  label: string;
  old: string;
  next: string;
}

/** What stands between a sailing and one of its shipments. */
export interface ShipmentFactsDiff {
  /** What the copy would write. Empty when the shipment agrees, and when it is skipped. */
  changes: FactChange[];
  /** What differs and is never copied - the ports: a shipment on the wrong lane is for a person to judge. */
  mismatches: { label: string; shipment: string; sailing: string }[];
  /** Why the shipment is left alone, in words; null when it is not. */
  skipped: string | null;
  /** Skipped as it takes these from its master job, and still going: what differs is shown all the same. */
  fromMasterJob?: true;
}

/**
 * What a sailing gives that its holder (a shipment, or the sailing's Master Job) has otherwise: the vessel and the
 * voyage once the vessel is named (a week is no vessel) and the departure date as the ETD - each only where the sailing has
 * it. Its cut-off is not given: it is the hub's, and the Closing Date is the carrier's (Council Outlay 19, W1). Capitals alone make no other vessel or voyage, as where a Master Job is made
 * (lib/coLoadingMasterJob factsForMasterJob).
 */
export function factChanges(
  sailing: Pick<SailingStored, "vessel" | "voyage" | "departureDate">,
  holder: { vessel?: string | null; voyage?: string | null; estimatedDeparture?: string | null },
): FactChange[] {
  const changes: FactChange[] = [];
  const give = (field: CopiedField, label: string, old: string | null | undefined, next: string | null) => {
    if (next && next.trim().toLowerCase() !== (old ?? "").trim().toLowerCase()) changes.push({ field, label, old: (old ?? "").trim(), next });
  };
  const named = sailingWeek(sailing.vessel) === null;
  give("vessel", "Vessel", holder.vessel, named ? sailing.vessel : null);
  give("voyage", "Voyage", holder.voyage, named ? sailing.voyage : null);
  give("estimatedDeparture", "ETD", holder.estimatedDeparture, sailing.departureDate);
  return changes;
}

/** A place read for comparing: its UN/LOCODE when it carries one ("Shanghai (CNSHA)"), else its text, in lower case. */
export const placeKey = (place: string) => (/\(([A-Za-z]{5})\)\s*$/.exec(place)?.[1] ?? place).trim().toLowerCase();

/**
 * A sailing's facts beside one of its shipments. The copy writes the vessel and the voyage once the
 * vessel is named (a week is no vessel) and the departure date as the shipment's ETD - each only
 * where the sailing has it, so nothing on a shipment is ever blanked. Never its Closing Date (factChanges).
 * A shipment in a master job takes these from its master job; a cancelled one, one that has
 * departed, and a Short-shipped one - it is not in this box - are left as they are. The ports are compared and never written. `etaPort`: the sailing's ETA worked out from
 * its service's transit days (Council Outlay 19, K1), offered where the shipment has none or its ETD moves with it - an
 * ETA beside the right ETD is the carrier's own word, closer than our count of days.
 */
export function shipmentFactsDiff(sailing: SailingStored, shipment: ShipmentFacts, cancelledStatus: string, etaPort: string | null = null): ShipmentFactsDiff {
  const mismatches: ShipmentFactsDiff["mismatches"] = [];
  for (const [label, mine, theirs] of [
    ["Port of Loading", shipment.pol, sailing.pol],
    ["Port of Discharge", shipment.pod, sailing.pod],
  ] as const)
    if (mine.trim() && placeKey(mine) !== placeKey(theirs)) mismatches.push({ label, shipment: mine.trim(), sailing: theirs });
  const skipped = shipment.masterJobId
    ? "In a master job: its vessel and dates come from there."
    : shipment.status === cancelledStatus
      ? "Cancelled."
      : shipment.actualDeparture
        ? "Has departed already."
        : shipment.loadState === "short_shipped"
          ? "Short-shipped: it is not in this box."
          : null;
  // A skipped shipment still shows what differs: the row says why nothing will be written.
  const fromMasterJob = !!shipment.masterJobId && shipment.status !== cancelledStatus && !shipment.actualDeparture;
  const changes = factChanges(sailing, shipment);
  const eta = shipment.estimatedArrival;
  if (etaPort && eta !== undefined && eta !== etaPort && (!eta || changes.some((c) => c.field === "estimatedDeparture"))) changes.push({ field: "estimatedArrival", label: "ETA", old: eta ?? "", next: etaPort });
  return { changes, mismatches, skipped, ...(fromMasterJob ? { fromMasterJob: true as const } : {}) };
}

/**
 * Of what the sailing would change on a shipment just put on it, what is written at once (Council Outlay 19, K1, D1): only
 * what the shipment has empty. The rest is asked. A voyage never goes beside another vessel, nor a vessel beside another
 * voyage, nor an ETA beside another ETD: those stay with the field that differs.
 */
export function emptyToFill(changes: readonly FactChange[]): { fill: FactChange[]; ask: FactChange[] } {
  const differs = (field: CopiedField) => changes.some((c) => c.field === field && c.old !== "");
  const ship = differs("vessel") || differs("voyage");
  const fill = changes.filter((c) => c.old === "" && !(ship && (c.field === "vessel" || c.field === "voyage")) && !(c.field === "estimatedArrival" && differs("estimatedDeparture")));
  return { fill, ask: changes.filter((c) => !fill.includes(c)) };
}

const czDay = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}`;

/**
 * The stage others have reported already, for a person to set with one click (Council Outlay 19, K3): Devanned once our
 * warehouse has stripped the box, Arrived once its Master Job holds the day it arrived. Null when there is none to offer.
 */
export function stageOfferOf(stage: string, actualArrival: string | null, stripped: boolean, today: string): { stage: "arrived" | "devanned"; why: string } | null {
  if (stage !== "departed" && stage !== "arrived") return null;
  if (stripped) return { stage: "devanned", why: "Our warehouse has stripped its containers." };
  if (stage === "departed" && actualArrival && actualArrival <= today) return { stage: "arrived", why: `Its Master Job holds the arrival ${czDay(actualArrival)}.` };
  return null;
}
