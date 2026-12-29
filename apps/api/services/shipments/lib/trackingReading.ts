// What a read tracking document says, as facts a person can look over and keep (Council Outlay 8,
// D18): arrival notices, carrier delay notices, terminal mails, rail and airline notices, pasted or
// uploaded. A document is a source like any other: it proposes ATA and ATD, it may set ETD and ETA
// while the actual date is empty, and the day is the one it prints (D5). Pure, so it is unit-tested.

import { isRealYmd } from "../../../lib/businessDate";
import { jobPortText } from "./jobPorts";
import { CLOCK_EVENT_KINDS } from "./detentionClock";
import { effectChanges, effectOf, labelOfKind, recordRefusal, setsWord, type EventEffect, type TrackingKind } from "./trackingEvents";
import type { ShipmentRecord } from "../schemas/shipment.schema";

export interface ReadFact {
  kind: string;
  label: string;
  occurredOn: string;
  place: string;
  vessel: string;
  note: string;
  /** The box it is about; "" for the shipment as a whole. */
  containerNumber: string;
  /** What keeping it does: sets a date, proposes one, or only records the fact. */
  effect: "apply" | "propose" | "none";
  /** The date in words ("ATA"); "" when it touches none. */
  sets: string;
  /** The day it takes the place of on the shipment; "" when that has none, or nothing is set by keeping it. */
  replaces: string;
  /** Read from this document before: keeping it again adds nothing. */
  alreadyKept: boolean;
  /** Why it can't be kept ("Arrived can't be later than tomorrow"); "" when it can. */
  refusal: string;
}

/** The vessel and voyage a notice names, when they differ from the job's and nothing has sailed yet. */
export interface VesselChange {
  vessel: string;
  voyage: string;
  /** The ones the job has now. */
  replaces: { vessel: string; voyage: string };
}

export interface ReadingPreview {
  facts: ReadFact[];
  lastFreeDayChanges: LastFreeDayChange[];
  vesselChange: VesselChange | null;
  containersFound: string[];
  /** The document names containers and none of them is on this shipment: probably the wrong one. */
  otherShipment: boolean;
}

const DATED: readonly { field: string; kind: TrackingKind; place?: "pol" | "pod" | "transhipment"; note?: string }[] = [
  { field: "Loaded On Board", kind: "loaded", place: "pol" },
  { field: "ATD", kind: "departed", place: "pol" },
  { field: "Transhipment Arrived", kind: "ts_arrived", place: "transhipment" },
  { field: "Transhipment Departed", kind: "ts_departed", place: "transhipment" },
  { field: "ATA", kind: "arrived", place: "pod" },
  { field: "Discharged", kind: "discharged", place: "pod" },
  { field: "Gate Out", kind: "terminal_out", place: "pod" },
  { field: "Delivered", kind: "delivered" },
  { field: "Empty Returned", kind: "empty_returned" },
  { field: "New ETD", kind: "etd_changed", note: "From a document" },
  { field: "New ETA", kind: "eta_changed", note: "From a document" },
];

const czDay = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}`;

const CONTAINER = /[A-Z]{4}\s?-?\s?\d{6}\s?-?\s?\d/g;

/** The container numbers a document names, in one form. */
export function containersIn(text: string | undefined): string[] {
  const found = (text ?? "").toUpperCase().match(CONTAINER) ?? [];
  return [...new Set(found.map((c) => c.replace(/[^A-Z0-9]/g, "")))];
}

const LAST_FREE_DAY = "Last Free Day";

/**
 * The days a notice gives its containers one by one, when they are not the same for all ("Container Dates":
 * "MSCU4839205 | Empty Returned | 2026-12-29; TGHU7712046 | Empty Returned | 2026-12-31"): by field, then by
 * container. What is no container, field or day is left out.
 */
export function containerDaysIn(text: string | undefined): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  for (const line of (text ?? "").split(/[;\n]/)) {
    const [box, field = "", day = ""] = line.split("|").map((v) => v.trim());
    const [containerNumber] = containersIn(box);
    if (!containerNumber || !field || !isRealYmd(day.slice(0, 10))) continue;
    out.set(field, (out.get(field) ?? new Map<string, string>()).set(containerNumber, day.slice(0, 10)));
  }
  return out;
}

/** A document's word on a date the shipment already has that day for is no news: nothing to set or confirm. */
export function documentEffect(kind: TrackingKind, shipment: ShipmentRecord, day: string): EventEffect {
  const effect = effectOf(kind, "document", shipment, day);
  return effect.mode !== "none" && !effectChanges(effect, shipment) ? { mode: "none", field: "", value: null } : effect;
}

/** What the shipment has in a field now; "" for nothing. */
export const heldBy = (shipment: ShipmentRecord, field: string): string => String(shipment[field as keyof ShipmentRecord] ?? "").trim();

/** What a notice would change of the vessel and voyage: only while the actual departure is empty (D3). */
function vesselChangeOf(vessel: string, voyage: string, shipment: ShipmentRecord): VesselChange | null {
  if (shipment.actualDeparture) return null;
  const differs = (read: string, held: string) => !!read && read.toUpperCase() !== (held ?? "").trim().toUpperCase();
  if (!differs(vessel, shipment.vessel) && !differs(voyage, shipment.voyage)) return null;
  return { vessel: vessel || shipment.vessel, voyage: voyage || shipment.voyage, replaces: { vessel: shipment.vessel, voyage: shipment.voyage } };
}

/** The facts in what was read, in the order they happen. */
export function readingPreview(extracted: Record<string, string>, shipment: ShipmentRecord, shipmentContainers: readonly string[], keptIds: ReadonlySet<string>, today: string): ReadingPreview {
  const value = (field: string) => (extracted[field] ?? "").trim();
  const vessel = [value("Vessel"), value("Voyage")].filter(Boolean).join(" ");
  // A sea job's old carrier code by its port's name, as the job shows it (mock council S4-1; lib/jobPorts).
  const placeOf = { pol: jobPortText(shipment.pol, shipment), pod: jobPortText(shipment.pod, shipment), transhipment: value("Transhipment Port") };

  const containersFound = containersIn(value("Container Numbers"));
  const ours = new Set(shipmentContainers.map((c) => c.toUpperCase()));
  const containerDays = containerDaysIn(value("Container Dates"));
  const ownOf = (numbers: string[]) => (numbers.some((c) => ours.has(c)) ? numbers.filter((c) => ours.has(c)) : numbers);
  // A box's own free time runs on its own days (lib/detentionClock): what happened to the boxes a notice names is told
  // of each of them, so boxes discharged or returned on different days, by one notice or several, keep their own day.
  const boxDays = (field: string, day: string): [containerNumber: string, day: string][] => {
    const own = containerDays.get(field) ?? new Map<string, string>();
    const named = ownOf([...new Set([...own.keys(), ...(day ? containersFound : [])])]);
    return named.flatMap((c): [string, string][] => (own.get(c) ?? day ? [[c, own.get(c) ?? day]] : []));
  };

  const facts: ReadFact[] = [];
  const add = (kind: TrackingKind, occurredOn: string, place: string, note: string, withVessel = "", containerNumber = "") => {
    const effect = documentEffect(kind, shipment, occurredOn);
    facts.push({
      kind,
      label: labelOfKind(kind, shipment),
      occurredOn,
      place,
      vessel: withVessel,
      note,
      containerNumber,
      effect: effect.mode,
      sets: effect.mode === "none" ? "" : setsWord(effect.field),
      replaces: effect.mode === "apply" ? heldBy(shipment, effect.field) : "",
      alreadyKept: keptIds.has(readingExternalId({ kind, occurredOn, note, containerNumber })),
      refusal: recordRefusal({ kind, occurredOn, note }, shipment, today) ?? "",
    });
  };

  for (const d of DATED) {
    const stated = value(d.field).slice(0, 10);
    const day = isRealYmd(stated) ? stated : "";
    if ((CLOCK_EVENT_KINDS as readonly string[]).includes(d.kind)) {
      const boxes = boxDays(d.field, day);
      for (const [containerNumber, on] of boxes) add(d.kind, on, d.place ? placeOf[d.place] : "", d.note ?? "", "", containerNumber);
      if (boxes.length > 0) continue;
    }
    if (!day) continue;
    // The plan it announces is the plan already held: nothing moved.
    if ((d.kind === "etd_changed" && shipment.estimatedDeparture === day) || (d.kind === "eta_changed" && shipment.estimatedArrival === day)) continue;
    add(d.kind, day, d.place ? placeOf[d.place] : "", d.note ?? "", d.kind === "ts_departed" || d.kind === "departed" ? vessel : "");
  }
  const hold = value("Customs Hold");
  if (hold) add("hold", today, "", hold);
  const available = value("Available From");
  if (isRealYmd(available.slice(0, 10))) add("note", today, "", `Available from ${czDay(available.slice(0, 10))}`);
  const lastFree = value(LAST_FREE_DAY).slice(0, 10);
  const freeDays = containerDays.get(LAST_FREE_DAY);
  if (freeDays) for (const [containerNumber, day] of boxDays(LAST_FREE_DAY, isRealYmd(lastFree) ? lastFree : "")) add("note", today, "", `Last free day ${czDay(day)}`, "", containerNumber);
  else if (isRealYmd(lastFree)) add("note", today, "", `Last free day ${czDay(lastFree)}`);

  return { facts, lastFreeDayChanges: [], vesselChange: vesselChangeOf(value("Vessel"), value("Voyage"), shipment), containersFound, otherShipment: containersFound.length > 0 && ours.size > 0 && !containersFound.some((c) => ours.has(c)) };
}

export interface LastFreeDayChange {
  day: string;
  containerIds: string[];
  containerNumbers: string[];
  /** The carrier's day these boxes have now; "" for none. */
  replaces: string;
}

/**
 * The last free day a notice states, for the boxes it names, or every box of the job when it names
 * no container at all: one entry per day, as boxes may have their own ("Container Dates"), and per day it
 * takes the place of, so each can be shown and checked. A notice
 * naming only other boxes says nothing of this job's.
 */
export function lastFreeDayChangesOf(extracted: Record<string, string>, containers: readonly { id: string; containerNumber: string; lastFreeDay?: string | null }[]): LastFreeDayChange[] {
  const stated = (extracted[LAST_FREE_DAY] ?? "").trim().slice(0, 10);
  const day = isRealYmd(stated) ? stated : "";
  const own = containerDaysIn(extracted["Container Dates"]).get(LAST_FREE_DAY) ?? new Map<string, string>();
  const named = new Set([...containersIn(extracted["Container Numbers"]), ...own.keys()]);
  const changes = new Map<string, LastFreeDayChange>();
  for (const box of named.size > 0 ? containers.filter((c) => named.has(c.containerNumber)) : containers) {
    const its = own.get(box.containerNumber) ?? day;
    if (!its || box.lastFreeDay === its) continue;
    const replaces = box.lastFreeDay ?? "";
    const key = `${its} ${replaces}`;
    const change = changes.get(key) ?? { day: its, containerIds: [], containerNumbers: [], replaces };
    change.containerIds.push(box.id);
    change.containerNumbers.push(box.containerNumber);
    changes.set(key, change);
  }
  return [...changes.values()];
}

// What a notice says with no day of its own (a customs hold, available from, the last free day) is
// dated by the day it is read, so that day is no part of what it is.
const UNDATED_KINDS: ReadonlySet<string> = new Set<TrackingKind>(["hold", "note"]);

/** The id a kept fact goes by, with the box it is about when it names one: reading the same document again, on any day, adds nothing. */
export const readingExternalId = (fact: { kind: string; occurredOn: string; note: string; containerNumber?: string }) =>
  `document:${fact.kind}:${UNDATED_KINDS.has(fact.kind) ? "" : `${fact.occurredOn}:`}${fact.note}${fact.containerNumber ? `:${fact.containerNumber}` : ""}`;
