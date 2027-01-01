// What goes with a move of shipments from one Co-Loading sailing to another - a roll (Owl Council 2,
// L4, T3, S1, S2). A move by itself changes only which box a shipment is in: the shipment kept the
// old vessel and dates, stayed on the old sailing's Master Job, and nobody in sales heard of it.
// Here: what the one who moves may ask for with it, what came of it in words, and the line that
// tells the shipment's people. And "Departed": what its Actual Departure is written to. Pure.

import { isRealYmd } from "../../../lib/businessDate";
import { userByEmail, type CompanyUser } from "../../../lib/personPick";
import type { ContainerLine } from "../interfaces/interfaces";
import { notMarked } from "./coLoadingLoadState";
import { sailingWeek, stageHasLeft } from "./coLoadingSailing";
import { FULL_LOAD, houseContainerLines, type MasterContainer } from "./masterJobSync";

/** What a move may take with it; each is asked for, never done unasked. */
export interface RollOptions {
  /** Write the new sailing's vessel, voyage, departure, cut-off and ETA to the shipments, through each shipment's own rules. */
  copyFacts: boolean;
  /** Take the shipments off the Master Job of the sailing they leave, where they are on it, with what the old box gave them. */
  leaveMasterJob: boolean;
}

/** What came of a move and of what was asked with it. */
export interface RollOutcome {
  moved: number;
  /** The shipments the new sailing's facts were written to: something was really written (Test Council S1-03). */
  copied: number;
  /** The shipments taken off the old sailing's Master Job. */
  leftMasterJob: number;
  /** What could not be done or was left as it is, and the departure taken back from a shipment that did not sail (Review R1-M1), each a sentence for the one who moved them. */
  notes: string[];
}

// A person is kept by e-mail; an old value may carry a name after it ("a@b.cz — Name").
const personOf = (value: string) => value.split(" — ")[0]!.trim();

/** A day as the app writes it to people: 18.12.2026. */
export const dayWords = (day: string): string => (/^\d{4}-\d{2}-\d{2}$/.test(day) ? `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}` : day);

/** A list in words: "a", "a and b", "a, b and c". */
export const listWords = (items: readonly string[]) => (items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/** Who a line in a shipment's chat tags: its Person in Charge and its Sales Person, never the one who writes it. */
export function toTag(shipment: { personInCharge: string; salesPerson: string }, users: readonly CompanyUser[], authorId: string): CompanyUser[] {
  const tagged: CompanyUser[] = [];
  for (const field of [shipment.personInCharge, shipment.salesPerson]) {
    const user = userByEmail(personOf(field), [...users]);
    if (user && user.id !== authorId && !tagged.includes(user)) tagged.push(user);
  }
  return tagged;
}
const tagLine = (tagged: readonly CompanyUser[]) => tagged.map((u) => `@${u.displayName || u.email}`).join(" ");

/** The fields a moved sailing writes onto a shipment, as its chat names them. */
const MOVED_FIELDS = [
  ["vessel", "Vessel"],
  ["voyage", "Voyage"],
  ["estimatedDeparture", "ETD"],
  ["estimatedArrival", "ETA"],
] as const;
export type MovedFacts = Partial<Record<(typeof MOVED_FIELDS)[number][0], string | null>>;

/**
 * The line in a shipment's chat after its sailing moved (Council Outlay 19, K1): what really changed on the shipment, read
 * before and after the writing. Null when nothing did: then there is nothing to tell.
 */
export function sailingMovedNotice(
  shipment: { jobNumber: string; personInCharge: string; salesPerson: string },
  sailing: string,
  before: MovedFacts,
  after: MovedFacts,
  users: readonly CompanyUser[],
  authorId: string,
): { message: string; tagged: CompanyUser[] } | null {
  const changed = MOVED_FIELDS.flatMap(([field, label]) => {
    const [was, now] = [(before[field] ?? "").trim(), (after[field] ?? "").trim()];
    return was === now ? [] : [`${label} ${was ? dayWords(was) : "none"} → ${now ? dayWords(now) : "none"}`];
  });
  if (changed.length === 0) return null;
  const tagged = toTag(shipment, users, authorId);
  const lines = [`${shipment.jobNumber || "This shipment"}: its Co-Loading sailing ${sailing} was changed. ${changed.join(", ")}.`, "Check whether the customer is to be told."];
  if (tagged.length) lines.push(tagLine(tagged));
  return { message: lines.join("\n"), tagged };
}

/**
 * The line in a moved shipment's chat, tagging its Person in Charge and its Sales Person (decision
 * D11) - never the one who moved it: they know. It says where the shipment went and why, what was
 * written to it and taken off it, and what may still show the old sailing - only what really
 * happened (Test Council S1-03): the customer is told the right thing.
 */
export function rolledNotice(
  shipment: { jobNumber: string; personInCharge: string; salesPerson: string },
  move: { from: string; to: string; reason: string },
  done: { written: readonly string[]; cleared: readonly string[]; stale: readonly string[] },
  users: readonly CompanyUser[],
  authorId: string,
): { message: string; tagged: CompanyUser[] } {
  const tagged = toTag(shipment, users, authorId);
  const lines = [`${shipment.jobNumber || "This shipment"} was moved from Co-Loading sailing ${move.from} to ${move.to}: ${move.reason}`];
  if (done.written.length) lines.push(`Written from ${move.to}: ${listWords(done.written)}.`);
  if (done.cleared.length) lines.push(`Taken off it as the old box's: ${listWords(done.cleared)}.`);
  lines.push(done.stale.length > 0 ? `Check before the customer is told: ${done.stale.join(", and ")}.` : "The customer is still to be told.");
  if (tagged.length) lines.push(tagLine(tagged));
  return { message: lines.join("\n"), tagged };
}

// ─── What a roll writes onto a shipment (Test Council S1-03) ───

/** A shipment as a roll finds it: the fields the old box may have given it, and its container lines. */
export interface RolledShipment {
  id: string;
  status: string;
  vessel: string;
  voyage: string;
  shippingLine: string;
  estimatedDeparture: string | null;
  estimatedArrival: string | null;
  etaWarehouse: string | null;
  closingDate: string | null;
  vgmClosing: string | null;
  siClosing: string | null;
  amsDeadline: string | null;
  isfDeadline: string | null;
  actualDeparture: string | null;
  actualArrival: string | null;
  masterBolNumber: string;
  bookingNumber: string;
  /** The Master Job it is in after the move: still the old box's when it was not taken off, or another one. */
  masterJobId: string | null;
  /** A Full Load shipment's container is its own: it goes with it. */
  loadType?: string;
  containers: ContainerLine[];
}

/** The sailing a shipment is rolled to, or the one it left: its facts and its worked-out ETA (null when its service has no transit days). */
export interface RollSailing {
  vessel: string;
  voyage: string;
  departureDate: string | null;
  cutoffDate: string | null;
  etaPort: string | null;
  /** Its service's transit days could not be read: no ETA is known, which is not the same as none worked out. */
  transitUnread?: boolean;
}

/**
 * The references and dates a box writes onto its shipments through its Master Job, which a roll
 * off it takes away where the shipment still holds the box's own value: one of its own stays.
 * Its times go with their dates (the shipment's update clears a time whose date moved). The
 * shipping line goes with them, also when the new sailing's facts are written: a sailing names no
 * line, so the old one would stay on the customer's link (second review, Minor 6).
 */
const OLD_BOX_FIELDS = [
  ["shippingLine", "shipping line"],
  ["masterBolNumber", "Master B/L"],
  ["bookingNumber", "booking number"],
  ["estimatedArrival", "ETA"],
  ["etaWarehouse", "ETA Warehouse/HUB"],
  ["closingDate", "Closing Date"],
  ["vgmClosing", "VGM closing"],
  ["siClosing", "SI closing"],
  ["amsDeadline", "AMS deadline"],
  ["isfDeadline", "ISF deadline"],
] as const;
/**
 * The box's sailing as its Master Job wrote it onto its shipments, which a take-off that writes no
 * new sailing takes away too, where the shipment still holds the box's own value (Review R1-m7): the
 * customer's link would else show a vessel the shipment is not on. With the new sailing's facts asked
 * for, they come from there.
 */
const OLD_SAILING_FIELDS = [
  ["vessel", "vessel"],
  ["voyage", "voyage"],
  ["estimatedDeparture", "ETD"],
] as const;
const TEXT_FIELDS = new Set<string>(["masterBolNumber", "bookingNumber", "vessel", "voyage", "shippingLine"]);

/** The old box's Master Job as it stood: its values (its sailing and its ATD and ATA too) and its container list. */
export type OldMasterJob = { [K in (typeof OLD_BOX_FIELDS)[number][0] | (typeof OLD_SAILING_FIELDS)[number][0] | "actualDeparture" | "actualArrival"]?: string | null } & { loadType?: string | null; containers: readonly MasterContainer[] };

/** What a roll writes onto one shipment, and what it says of it. */
export interface RollWrite {
  /** The shipment's update: empty when nothing changes. */
  data: Record<string, unknown>;
  /** What was written from the new sailing, in words: "ETD 25.12.2026". */
  written: string[];
  /** What of the old box was taken off it, in words: "container MSKU1234567", "Master B/L". */
  cleared: string[];
  /** What it may still show of the old sailing, in words, to check before the customer is told. */
  stale: string[];
  /** The ETA Warehouse/HUB it had before and keeps: a roll writes none. Null for none, and when the new sailing's facts were not written. */
  keptEtaWarehouse: string | null;
  /** Why the new sailing's facts were not written to it; null when they were (or not asked). */
  skipped: string | null;
  /** The shipment's update was refused (by its own rules): nothing of it was written. */
  failed?: boolean;
}

const filled = (v: string | null | undefined): v is string => typeof v === "string" && v.trim() !== "";

/**
 * What a roll writes onto a shipment (Test Council S1-03).
 * - `oldMasterJob` (given when the shipment was taken off the old sailing's Master Job in this
 *   roll): each reference and date the shipment still holds as that Master Job's own value is
 *   cleared - its shipping line too - and the containers that Master Job gave it are taken off - a value
 *   or a container of its own stays. Without `next`, its vessel, voyage and ETD go the same way (Review R1-m7). Its
 *   departure (ATD, ATA) is taken back before this, in an update of its own (departureTakenBack).
 * - `next` (given when the new sailing's facts are asked for): its vessel and voyage as they are -
 *   none while it is only a week ("WEEK 52" names no vessel) - its departure as ETD and, when its service has transit days, its ETA. A date the new sailing does not
 *   have is cleared where the shipment holds the old sailing's; otherwise it stays, named as one to
 *   check. Not to a shipment still in a Master Job (it takes its vessel and dates from there), nor
 *   one cancelled or departed.
 * Only what changes is written, so the shipment's History holds no empty step.
 */
export function rollWrite(shipment: RolledShipment, old: { sailing: RollSailing; masterJob: OldMasterJob | null }, next: RollSailing | null, cancelledStatus: string): RollWrite {
  if (shipment.status === cancelledStatus) return { data: {}, written: [], cleared: [], stale: [], keptEtaWarehouse: null, skipped: "Cancelled." };
  const original = new Map<string, string | null>(Object.entries(shipment).filter(([, v]) => v === null || typeof v === "string") as [string, string | null][]);
  // The shipment as this write leaves it, field by field; and what is said of each field changed.
  const now = new Map(original);
  const fields = new Map<string, { said: string; kind: "written" | "cleared" }>();
  const set = (field: string, value: string | null, said: string, kind: "written" | "cleared") => {
    if ((now.get(field) ?? "") === (value ?? "")) return false;
    now.set(field, value);
    // Said in the order last written: a date cleared as the old box's and written from the new sailing goes with the others written.
    fields.delete(field);
    fields.set(field, { said, kind });
    return true;
  };
  const blank = (field: string) => (TEXT_FIELDS.has(field) ? "" : null);
  const data: Record<string, unknown> = {};
  const gone: string[] = [];
  const stale: string[] = [];

  if (old.masterJob) {
    // With no new sailing written onto it, the box's own sailing is taken off it too (Review R1-m7).
    for (const [field, label] of next ? OLD_BOX_FIELDS : [...OLD_SAILING_FIELDS, ...OLD_BOX_FIELDS]) {
      const mine = now.get(field);
      const theirs = old.masterJob[field];
      if (filled(mine) && filled(theirs) && mine.trim() === theirs.trim()) set(field, blank(field), label, "cleared");
    }
    // The containers the Master Job gave it leave the shipment; one of its own stays, also when its number is on the
    // Master Job. A Full Load's containers are the houses' own, on either side: the Master Job's own leave has the same
    // rule (masterJob.service containersGivenTo).
    const given = shipment.loadType === FULL_LOAD || old.masterJob.loadType === FULL_LOAD ? [] : old.masterJob.containers.filter((c) => c.shipmentIds.includes(shipment.id));
    const lines = houseContainerLines(shipment.id, shipment.containers, [], [...given]);
    const off = lines ? shipment.containers.filter((c) => !lines.includes(c)) : [];
    if (lines && off.length > 0) {
      data.containers = lines;
      gone.push(...off.map((c) => `container ${c.containerNumber || "with no number"}`));
    }
  }

  const skipped = !next ? null : shipment.masterJobId ? "In a master job: its vessel and dates come from there." : shipment.actualDeparture ? "Has departed already." : null;
  if (next && !skipped) {
    if (sailingWeek(next.vessel) === null) {
      set("vessel", next.vessel, `Vessel ${next.vessel}`, "written");
      set("voyage", next.voyage, next.voyage ? `Voyage ${next.voyage}` : "no Voyage", "written");
    } else {
      // A week names no vessel: the old one is taken off rather than left to show the old box.
      const said = `no vessel yet (${next.vessel} names none)`;
      set("vessel", "", said, "written");
      set("voyage", "", said, "written");
    }
    // A date the new sailing has is written; one it lacks is cleared where it is still the old sailing's (or its Master Job's), else named.
    const dates: [string, string, string | null, (string | null | undefined)[]][] = [
      ["estimatedDeparture", "ETD", next.departureDate, [old.sailing.departureDate, old.masterJob?.estimatedDeparture]],
      // None is given: the cut-off is the hub's, the Closing Date the carrier's (Council Outlay 19, W1). One the old sailing once wrote is cleared.
      ["closingDate", "Closing Date", null, [old.sailing.cutoffDate, old.masterJob?.closingDate]],
      ["estimatedArrival", "ETA", next.etaPort, [old.sailing.etaPort, old.masterJob?.estimatedArrival]],
    ];
    for (const [field, label, value, oldOnes] of dates) {
      if (value) {
        set(field, value, `${label} ${dayWords(value)}`, "written");
        continue;
      }
      const mine = now.get(field);
      // Its service's transit days could not be read: the new ETA is not known - not "none" - and is said so.
      const unread = field === "estimatedArrival" && next.transitUnread === true;
      if (filled(mine) && oldOnes.some((o) => filled(o) && o === mine)) set(field, null, label, "cleared");
      else if (filled(mine)) {
        stale.push(`its ${label} ${dayWords(mine)} was kept: ${field === "closingDate" ? "it is the carrier's closing, which a sailing does not give" : field !== "estimatedArrival" ? "the new sailing has none" : unread ? "the new sailing's service's transit days could not be read" : !next.departureDate ? "the new sailing has no departure date yet" : "the new sailing's service has no transit days"}`);
        continue;
      }
      if (unread) stale.push("no ETA of the new sailing was written: its service's transit days could not be read");
    }
  }
  // Never written by a roll: one still on it is from before it, and is said as a kept Closing Date is.
  const warehouseDay = now.get("etaWarehouse");
  const keptEtaWarehouse = next && !skipped && filled(warehouseDay) ? warehouseDay : null;
  if (keptEtaWarehouse) stale.push(`its ETA Warehouse/HUB ${dayWords(keptEtaWarehouse)} was kept: a move writes none`);

  // Only what ends up other than it was is written and said - a field cleared and written back to its own value is no change.
  const written: string[] = [];
  const cleared: string[] = [...gone];
  for (const [field, { said, kind }] of fields) {
    const value = now.get(field) ?? null;
    if ((original.get(field) ?? "") === (value ?? "")) continue;
    data[field] = value;
    const list = kind === "written" ? written : cleared;
    if (!list.includes(said)) list.push(said);
  }
  return { data, written, cleared, stale, keptEtaWarehouse, skipped };
}

/** The day a sailing that has left went, as its shipments may carry it: its departure date, and its Master Job's ATD (Review R1-M1). */
export interface SailingDeparted {
  departureDate: string | null;
  masterJobAtd: string | null;
}

/**
 * What the box gave a shipment that did not sail in it, of its departure, taken back (Review R1-M1)
 * - on its own, before the rest of what the box gave it, so that a roll's copy then finds it as it
 * now is (not "Has departed already"):
 * - `offMasterJob` (taken off the box's Master Job, its values as they stood): its ATD and ATA where
 *   they are still that Master Job's - they came with it;
 * - `departed` (marked Short-shipped on, removed from or rolled off a sailing that has left), for a
 *   shipment in no Master Job - never on one, or just taken off: its ATD where it is the day that
 *   sailing left, its departure date or its Master Job's ATD.
 * A day of its own stays, and a cancelled shipment is left as it is. What is cleared, in words:
 * "ATD 20.11.2026". `toCheck`: an ATD that stays though the shipment did not sail in the box, as it
 * is neither of those days - a sailing set to Departed before Departed set its departure date
 * left the day typed on its shipments only (second review, Minor 1); named, never guessed at.
 */
export function departureTakenBack(
  shipment: { status: string; masterJobId: string | null; actualDeparture: string | null; actualArrival: string | null },
  offMasterJob: { actualDeparture?: string | null; actualArrival?: string | null } | null,
  departed: SailingDeparted | null,
  cancelledStatus: string,
): { data: { actualDeparture?: null; actualArrival?: null }; cleared: string[]; toCheck: string | null } {
  const data: { actualDeparture?: null; actualArrival?: null } = {};
  const cleared: string[] = [];
  if (shipment.status === cancelledStatus) return { data, cleared, toCheck: null };
  const atd = shipment.actualDeparture;
  const leftBehind = !!departed && !shipment.masterJobId;
  const boxDays = [offMasterJob?.actualDeparture, ...(departed && leftBehind ? [departed.departureDate, departed.masterJobAtd] : [])];
  const atdIsTheBox = filled(atd) && boxDays.some((d) => filled(d) && d === atd);
  if (atdIsTheBox) {
    data.actualDeparture = null;
    cleared.push(`ATD ${dayWords(atd)}`);
  }
  const ata = shipment.actualArrival;
  const boxAta = offMasterJob?.actualArrival;
  if (filled(ata) && filled(boxAta) && ata === boxAta) {
    data.actualArrival = null;
    cleared.push(`ATA ${dayWords(ata)}`);
  }
  return { data, cleared, toCheck: leftBehind && filled(atd) && !atdIsTheBox ? atd : null };
}

/**
 * An ATD left as it is on a shipment that did not sail in the box, as one to check (second review,
 * Minor 1): "CZLCL00000305: its ATD 20.11.2026 was left as it is - it is not the departure date of
 * WEEK 51 (18.11.2026): check it."
 */
export function atdToCheckWords(jobNumber: string, sailingName: string, atd: string, departed: SailingDeparted): string {
  const days = [
    ...(filled(departed.departureDate) ? [`the departure date of ${sailingName} (${dayWords(departed.departureDate)})`] : []),
    // The Master Job's ATD only where it tells another day than the departure date.
    ...(filled(departed.masterJobAtd) && departed.masterJobAtd !== departed.departureDate ? [`the ATD of its Master Job (${dayWords(departed.masterJobAtd)})`] : []),
  ];
  const why = days.length === 0 ? `${sailingName} has no departure date to tell it by` : days.length === 2 ? `it is neither ${days[0]} nor ${days[1]}` : `it is not ${days[0]}`;
  return `${jobNumber}: its ATD ${dayWords(atd)} was left as it is - ${why}: check it.`;
}

// ─── "Departed": where its Actual Departure goes (Test Council S1-01, S1-02, S1-04) ───

/** A shipment as "Departed" weighs it: what it carries, who its people are, and the Master Job it is in. */
export interface DepartureHouse {
  id: string;
  jobNumber: string;
  status: string;
  actualDeparture: string | null;
  personInCharge: string;
  holidayCover: string;
  masterJobId: string | null;
}

/** A shipment on the sailing, with its mark in the box. */
export interface DepartureLink extends DepartureHouse {
  loadState: string;
}

/**
 * Why a house of the sailing's Master Job did not sail on it, as far as the app knows (Review
 * R1-M2): marked Short-shipped on it, not marked on it, linked to another sailing, or on no sailing
 * at all - then nobody has said yet whether it sailed in this box.
 */
export type NotSailedPlace = "short_shipped" | "unmarked" | "other_sailing" | "off_sailing";

/** Whether a house that did not sail keeps its own dates on the Master Job: one marked Short-shipped (lib/masterJobSync withoutBoxFacts). */
export const keepsOwnDays = (h: { place: NotSailedPlace }): boolean => h.place === "short_shipped";

/** A house of the sailing's Master Job that did not sail on it, with its place; on another sailing, that sailing's name. */
export type NotSailedHouse = DepartureHouse & { place: NotSailedPlace; sailing?: string };

/** What becomes of the Master Job's ATD: written; it carries that day already; it, or a house on it, carries another (left unless replaced); not written while houses that did not sail and would get it stay on it; no Master Job with a loaded house. */
export type MasterJobStep = "write" | "same" | "differs" | "blocked" | "none";

/** An ATD already recorded that differs from the day, in words for the dialog: `onMasterJob`, replacing it is the Master Job's own write. */
export interface DifferingAtd {
  what: string;
  actualDeparture: string;
  onMasterJob: boolean;
}

/** What "Departed" with a day writes, worked out before anything is. */
export interface DeparturePlan {
  /** The Master Job's houses that did not sail on this sailing, whatever was answered for them: through the Master Job they would get its ATD. A cancelled one is not among them (Review R1-m8). */
  notSailed: NotSailedHouse[];
  /** Of them, those on no sailing that the person says sailed in this box: they carry the day through the Master Job. */
  saidSailed: NotSailedHouse[];
  /** Of them, those the person agreed to take off the Master Job first, as the dialog showed them (Review R1-M2). */
  leaving: NotSailedHouse[];
  /**
   * Of them, those that stay on it and would get its ATD: while one does, it is not written. A Short-shipped one is not
   * among them: on the Master Job it keeps its own vessel and dates (owner's decision, 29 Dec 2026).
   */
  staying: NotSailedHouse[];
  masterJob: MasterJobStep;
  /** The houses of the Master Job that carry the day once it is written (the ones that sailed). */
  throughMasterJob: DepartureHouse[];
  /** The houses that stay on the Master Job once those leaving are off and take its dates: its save writes every one of them, cancelled ones too, a Short-shipped one never. */
  staysOn: DepartureHouse[];
  /** With the Master Job's own ATD empty: the houses that stay on it carrying another ATD, written over only with `replace` (Review R1-m1). */
  otherDays: DepartureHouse[];
  /** The loaded shipments in no Master Job: written, carrying that day already, or carrying another (left unless replaced). */
  own: { link: DepartureLink; step: "write" | "same" | "differs" }[];
  /** Loaded shipments in another Master Job: their ATD comes from there. */
  otherMasterJob: DepartureLink[];
  /** The ATDs recorded that differ from the day, which are written over only with `replace`. */
  differing: DifferingAtd[];
  /**
   * The houses this changes, held to each house's rule first (S1-Q1 (a)) - as the Master Job's own
   * save checks them (Review R1-M2): with the Master Job written, every house that stays on it,
   * cancelled ones too; the houses taken off; and the shipments in no Master Job written.
   */
  touched: DepartureHouse[];
}

/**
 * What "Departed" on `day` writes, and to whom. What sailed are the counted shipments marked Loaded
 * - with `markLoaded`, the unmarked ones too, as the one who sets the stage says - and the houses of
 * the Master Job on no sailing that the person says sailed in this box (`sailedInBoxIds`). The
 * Master Job is written only once no house that did not sail and would get its ATD is on it (S1-01; a
 * Short-shipped one keeps its own dates, so it holds nothing back): only those the person
 * agreed to take off (`leaveMasterJobIds`, as the dialog showed them) are taken off it first - one
 * added since, or never asked about, stays, and its ATD is left with the answer saying why (Review
 * R1-M2). A cancelled house is counted nowhere: it neither holds the Master Job back nor is taken off
 * (R1-m8). An ATD already recorded is never overwritten unasked: only an empty one is filled, and one
 * that differs - the Master Job's, or with none of its own a house's on it (R1-m1) - is named and
 * replaced only with `replace` (S1-02). The houses touched are listed for the house's rule (S1-04).
 */
export function departurePlan(input: {
  day: string;
  masterJob: { id: string; mczNumber?: string; actualDeparture: string | null } | null;
  /** The Master Job's live houses, on the sailing or not. */
  houses: readonly DepartureHouse[];
  links: readonly DepartureLink[];
  /** The Master Job's houses linked to another live sailing, by id: that sailing's name. */
  elsewhere?: ReadonlyMap<string, string>;
  /** The Master Job's houses that were not in its box, by id - Short-shipped on this sailing, or left behind there before they left it: they keep their own dates (repository leftBehindOf). */
  leftBehind?: ReadonlySet<string>;
  markLoaded: boolean;
  leaveMasterJobIds?: readonly string[];
  sailedInBoxIds?: readonly string[];
  replace: boolean;
  cancelledStatus: string;
}): DeparturePlan {
  const counted = (s: { status: string }) => s.status !== input.cancelledStatus;
  const sailed = input.links.filter((l) => counted(l) && (l.loadState === "loaded" || (input.markLoaded && notMarked(l.loadState))));
  const sailedIds = new Set(sailed.map((l) => l.id));
  const linkOf = new Map(input.links.map((l) => [l.id, l]));
  const mj = input.masterJob;
  const notSailed: NotSailedHouse[] = mj
    ? input.houses
        .filter((h) => counted(h) && !sailedIds.has(h.id))
        .map((h): NotSailedHouse => {
          const link = linkOf.get(h.id);
          if (!link && input.leftBehind?.has(h.id)) return { ...h, place: "short_shipped" };
          if (link) return { ...h, place: link.loadState === "short_shipped" ? "short_shipped" : "unmarked" };
          const other = input.elsewhere?.get(h.id);
          return other !== undefined ? { ...h, place: "other_sailing", sailing: other } : { ...h, place: "off_sailing" };
        })
    : [];
  // The person's word, for the houses as the dialog showed them: only a house still on no sailing can be said to have sailed.
  const said = new Set(input.sailedInBoxIds ?? []);
  const saidSailed = notSailed.filter((h) => h.place === "off_sailing" && said.has(h.id));
  const saidIds = new Set(saidSailed.map((h) => h.id));
  const leave = new Set(input.leaveMasterJobIds ?? []);
  const leaving = notSailed.filter((h) => !saidIds.has(h.id) && leave.has(h.id));
  const staying = notSailed.filter((h) => !saidIds.has(h.id) && !leave.has(h.id) && !keepsOwnDays(h));
  const leavingIds = new Set(leaving.map((h) => h.id));
  const throughMasterJob = mj ? input.houses.filter((h) => sailedIds.has(h.id) || saidIds.has(h.id)) : [];
  // What a Master Job save writes once those are off: every house that stays on it, but for those left behind.
  const behindIds = new Set(notSailed.filter(keepsOwnDays).map((h) => h.id));
  const staysOn = mj ? input.houses.filter((h) => !leavingIds.has(h.id) && !behindIds.has(h.id)) : [];
  const otherDays = mj && !filled(mj.actualDeparture) ? staysOn.filter((h) => filled(h.actualDeparture) && h.actualDeparture !== input.day) : [];
  let step: MasterJobStep = "none";
  if (mj && throughMasterJob.length > 0) {
    if (staying.length > 0) step = "blocked";
    else if (mj.actualDeparture === input.day) step = "same";
    else if (filled(mj.actualDeparture) || otherDays.length > 0) step = input.replace ? "write" : "differs";
    else step = "write";
  }
  const own = sailed
    .filter((l) => !l.masterJobId)
    .map((link) => ({ link, step: !filled(link.actualDeparture) ? ("write" as const) : link.actualDeparture === input.day ? ("same" as const) : input.replace ? ("write" as const) : ("differs" as const) }));
  const otherMasterJob = sailed.filter((l) => l.masterJobId && l.masterJobId !== mj?.id);
  // Named whether or not `replace` is asked, so the dialog keeps offering it as it was ticked.
  const differing: DifferingAtd[] = [];
  if (mj && throughMasterJob.length > 0) {
    if (filled(mj.actualDeparture) && mj.actualDeparture !== input.day) differing.push({ what: `Master Job ${mj.mczNumber ?? ""}`.trim(), actualDeparture: mj.actualDeparture, onMasterJob: true });
    for (const h of otherDays) differing.push({ what: h.jobNumber, actualDeparture: h.actualDeparture ?? "", onMasterJob: true });
  }
  for (const o of own) if (filled(o.link.actualDeparture) && o.link.actualDeparture !== input.day) differing.push({ what: o.link.jobNumber, actualDeparture: o.link.actualDeparture, onMasterJob: false });
  const touched: DepartureHouse[] = [
    ...(step === "write" ? staysOn : []),
    ...leaving,
    ...own.filter((o) => o.step === "write").map((o) => o.link),
  ];
  return { notSailed, saidSailed, leaving, staying, masterJob: step, throughMasterJob, staysOn, otherDays, own, otherMasterJob, differing, touched };
}

/** A not-sailed house's place, in words for a note: "short-shipped", "on WEEK 52". */
export function notSailedWords(h: { place: NotSailedPlace; sailing?: string }): string {
  if (h.place === "short_shipped") return "short-shipped";
  if (h.place === "unmarked") return "not marked Loaded";
  if (h.place === "other_sailing") return h.sailing ? `on ${h.sailing}` : "on another sailing";
  return "on no sailing";
}

/**
 * Why this Actual Departure cannot be written with this stage, or null: it goes with a stage the
 * sailing leaves by - Departed, Arrived or Devanned (Test Council S1-12) - is a day that exists
 * (YYYY-MM-DD; 31.02. is none, and would reach the database as an error), and is not after `today`: a sailing has not left on a day still to come. Whether the change
 * really makes the sailing leave is judged on it under its lock.
 */
export function actualDepartureRefusal(stage: string, actualDeparture: string, today: string): string | null {
  if (!stageHasLeft(stage)) return "The actual departure is written when the sailing leaves: set it to Departed, Arrived or Devanned.";
  if (!isRealYmd(actualDeparture)) return "The actual departure is not a date.";
  if (actualDeparture > today) return "The actual departure cannot be after today.";
  return null;
}

/** What came of writing a sailing's Actual Departure to its Master Job and its loaded shipments, or of clearing it. */
export interface AtdOutcome {
  /** The shipments that carry the ATD now: written to each, or through the sailing's Master Job. */
  written: number;
  /** On a set-back: the shipments whose ATD of the sailing's departure was cleared (Test Council S1-08). */
  cleared?: number;
  /** What was not written, or left as it is, each a sentence. */
  notes: string[];
}

/** A count of shipments in words. */
export const shipmentsWords = (n: number) => (n === 1 ? "1 shipment" : `${n} shipments`);
