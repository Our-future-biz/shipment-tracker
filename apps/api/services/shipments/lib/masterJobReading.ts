import { isRealYmd } from "../../../lib/businessDate";
import type { MasterJobReadItem, MasterJobTrackedBox } from "../interfaces/interfaces";
import { jobPortText } from "./jobPorts";
import { actualDayRefusal } from "./fieldDefaults";
import { BOX_KINDS, orderRefusal, type BoxKind } from "./masterJobBoxes";
import { czDay, freightKindOf, labelOfKind, recordRefusal, type TrackingKind } from "./trackingEvents";
import { containerDaysIn, containersIn, readingExternalId } from "./trackingReading";

// What a carrier's notice says about a whole master job (Council Outlay 17, B4), as items a person ticks: its own dates
// go to all its shipments, what happened to a container to the shipments in it. Pure.

/** The master job as far as a notice is compared with it. */
export interface ReadMasterJob {
  vessel: string;
  voyage: string;
  pol: string;
  estimatedDeparture: string | null;
  estimatedArrival: string | null;
  actualDeparture: string | null;
  actualArrival: string | null;
  freightMode: string;
  tradeDirection: string;
}

export interface ReadHouse {
  id: string;
  /** The ids of what documents said of it already (readingExternalId). */
  kept: ReadonlySet<string>;
  containers: readonly string[];
}

export interface MasterJobReading {
  items: MasterJobReadItem[];
  containersFound: string[];
  /** The notice names containers and none of them is this master job's: probably another one's. */
  otherMasterJob: boolean;
}

/** An event an item keeps on shipments, beside what the page shows of it. */
export interface ReadEvent {
  kind: TrackingKind;
  occurredOn: string;
  note: string;
  place: string;
  vessel: string;
  containerNumber: string;
  shipmentIds: string[];
}

export type ReadItem = MasterJobReadItem & { events: ReadEvent[] };

const BOX_FIELDS: Readonly<Record<string, BoxKind>> = { Discharged: "discharged", "Gate Out": "terminal_out", "Empty Returned": "empty_returned" };
/** What goes onto every shipment, so it is refused to who may not change them all. */
const FOR_ALL: ReadonlySet<ReadItem["group"]> = new Set(["vessel", "date", "actual", "event"]);
const EVENT_FIELDS: Readonly<Record<string, TrackingKind>> = { "Loaded On Board": "loaded", "Transhipment Arrived": "ts_arrived", "Transhipment Departed": "ts_departed" };

/** Grouped by what `key` gives, in the order they come. */
function grouped<T>(all: readonly T[], key: (one: T) => string): T[][] {
  const groups = new Map<string, T[]>();
  for (const one of all) groups.set(key(one), [...(groups.get(key(one)) ?? []), one]);
  return [...groups.values()];
}

/** Why these milestones would put a container's days out of their order, by container; the ones it has count unless one of these replaces them. */
export function readOrderRefusal(items: readonly Pick<MasterJobReadItem, "group" | "kind" | "day" | "containers">[], boxes: readonly MasterJobTrackedBox[], mode: ReadMasterJob): string {
  const read = items.filter((i) => i.group === "milestone");
  for (const box of boxes) {
    const days: Partial<Record<BoxKind, string>> = Object.fromEntries(box.milestones.map((m) => [m.kind, m.day]));
    const own = read.filter((i) => i.containers.includes(box.containerNumber));
    for (const i of own) days[i.kind as BoxKind] = i.day;
    for (const i of own) {
      const wrong = orderRefusal(i.kind as BoxKind, i.day, days, box.containerNumber, mode);
      if (wrong) return wrong;
    }
  }
  return "";
}

export function masterJobReading(
  extracted: Record<string, string>,
  masterJob: ReadMasterJob,
  // `refusal`: why a container's own days may not be recorded; `refusalForAll`: why what goes onto every shipment may not.
  { import: isImport, boxes, houses, refusal, refusalForAll }: { import: boolean; boxes: readonly MasterJobTrackedBox[]; houses: readonly ReadHouse[]; refusal: string; refusalForAll: string },
  today: string,
): Omit<MasterJobReading, "items"> & { items: ReadItem[] } {
  const value = (field: string) => (extracted[field] ?? "").trim();
  const day = (field: string) => (isRealYmd(value(field).slice(0, 10)) ? value(field).slice(0, 10) : "");
  const air = freightKindOf(masterJob) === "air";
  const ours = new Set([...boxes.map((b) => b.containerNumber), ...houses.flatMap((h) => h.containers)]);
  const dates = containerDaysIn(value("Container Dates"));
  const containersFound = [...new Set([...containersIn(value("Container Numbers")), ...[...dates.values()].flatMap((d) => [...d.keys()])])];
  const otherMasterJob = containersFound.length > 0 && ours.size > 0 && !containersFound.some((c) => ours.has(c));
  const items: ReadItem[] = [];
  const add = (item: Pick<ReadItem, "group" | "kind" | "label" | "day"> & Partial<ReadItem>) => {
    const full = { containers: [], text: "", replaces: "", refusal: "", note: "", events: [], ...item };
    if (!full.refusal && FOR_ALL.has(full.group)) full.refusal = refusalForAll;
    const key = [full.group, full.kind, full.day, full.text, full.replaces, ...full.containers].join("|");
    items.push({ key, ticked: !otherMasterJob && !full.refusal && full.group !== "actual", ...full });
  };

  const { actualDeparture, actualArrival } = masterJob;
  const differs = (read: string, held: string) => !!read && read.toUpperCase() !== held.trim().toUpperCase();
  const named = { vessel: value("Vessel"), voyage: value("Voyage") };
  if (!actualDeparture && (differs(named.vessel, masterJob.vessel) || differs(named.voyage, masterJob.voyage))) {
    // Another vessel's voyage is not this one's: what the notice leaves out is cleared then, else kept.
    const voyage = named.voyage || (differs(named.vessel, masterJob.vessel) ? "" : masterJob.voyage);
    add({
      group: "vessel",
      kind: "vessel",
      label: air ? "Flight" : "Vessel and voyage",
      day: "",
      text: JSON.stringify([named.vessel || masterJob.vessel, voyage]),
      replaces: [masterJob.vessel, masterJob.voyage].filter(Boolean).join(" "),
      note: [named.vessel || masterJob.vessel, voyage].filter(Boolean).join(" "),
    });
  }
  const [etd, eta, atd, ata] = [day("New ETD"), day("New ETA"), day("ATD"), day("ATA")];
  if (etd && !actualDeparture && etd !== masterJob.estimatedDeparture) add({ group: "date", kind: "estimatedDeparture", label: "ETD", day: etd, replaces: masterJob.estimatedDeparture ?? "" });
  if (eta && !actualArrival && eta !== masterJob.estimatedArrival) add({ group: "date", kind: "estimatedArrival", label: "ETA", day: eta, replaces: masterJob.estimatedArrival ?? "" });
  // The day the shipments may be taxed by: a person's tick confirms it, never the notice alone (D3 of the tracking).
  for (const [field, label, read, held] of [["actualDeparture", "ATD", atd, actualDeparture], ["actualArrival", "ATA", ata, actualArrival]] as const) {
    if (read && read !== held) add({ group: "actual", kind: field, label, day: read, replaces: held ?? "", refusal: actualDayRefusal({ [field]: read }, { ...masterJob }, today) ?? "" });
  }

  // A notice of some of the containers is not about the shipments in the others.
  const namedBoxes = containersFound.filter((c) => ours.has(c));
  const partly = namedBoxes.length > 0 && namedBoxes.length < ours.size;
  const inBox = (containerNumber: string) => houses.filter((h) => h.containers.includes(containerNumber)).map((h) => h.id);
  const vessel = [named.vessel, named.voyage].filter(Boolean).join(" ");
  const event = (kind: TrackingKind, label: string, occurredOn: string, place: string, note: string, containers: string[] = []) => {
    const about: ReadEvent = { kind, occurredOn, note, place, vessel: kind === "ts_departed" ? vessel : "", containerNumber: "", shipmentIds: [] };
    const ofBoxes = (numbers: readonly string[], ids: (containerNumber: string) => string[] = inBox) => numbers.map((containerNumber) => ({ ...about, containerNumber, shipmentIds: ids(containerNumber) }));
    // Said of a whole shipment once: of one with another container too, by the container named.
    const whole = houses.filter((h) => !partly || (h.containers.length > 0 && h.containers.every((c) => namedBoxes.includes(c)))).map((h) => h.id);
    const all = containers.length > 0 ? ofBoxes(containers) : [{ ...about, shipmentIds: whole }, ...(partly ? ofBoxes(namedBoxes, (c) => inBox(c).filter((id) => !whole.includes(id))) : [])];
    const events = all
      .map((e) => ({ ...e, shipmentIds: e.shipmentIds.filter((id) => !houses.find((h) => h.id === id)!.kept.has(readingExternalId(e))) }))
      .filter((e) => e.shipmentIds.length > 0);
    if (events.length === 0) return;
    add({ group: "event", kind, label, day: occurredOn, text: note, note, containers: partly && containers.length === 0 ? namedBoxes : events.flatMap((e) => e.containerNumber || []), events, refusal: recordRefusal({ kind, occurredOn, note }, masterJob, today) ?? "" });
  };

  // The containers a day of a notice is about: the ones it names; all of the master job's when it names none.
  const daysOf = (field: string): [containerNumber: string, day: string][] => {
    const own = dates.get(field) ?? new Map<string, string>();
    const general = day(field);
    const about = containersFound.length > 0 ? namedBoxes : [...ours];
    return about.flatMap((c): [string, string][] => (own.get(c) || general ? [[c, own.get(c) || general]] : []));
  };

  for (const [field, kind] of Object.entries(EVENT_FIELDS)) {
    const on = day(field);
    if (on && !otherMasterJob) event(kind, labelOfKind(kind, masterJob), on, kind === "loaded" ? jobPortText(masterJob.pol, masterJob) : value("Transhipment Port"), "");
  }
  for (const [field, kind] of Object.entries(BOX_FIELDS)) {
    const read = daysOf(field);
    const label = labelOfKind(kind, masterJob);
    if (!isImport) {
      for (const same of grouped(read, ([, on]) => on)) event(kind, label, same[0]![1], "", "", same.map(([c]) => c));
      if (read.length === 0 && containersFound.length === 0 && day(field)) event(kind, label, day(field), "", "");
      continue;
    }
    const news = read.flatMap(([containerNumber, on]) => {
      const box = boxes.find((b) => b.containerNumber === containerNumber && b.shipments.length > 0);
      const had = box?.milestones.find((m) => m.kind === kind);
      return box && (had?.day !== on || had.differs.length > 0) ? [{ containerNumber, on, had: had?.day ?? "", mayRecord: box.mayRecord }] : [];
    });
    for (const same of grouped(news, (n) => `${n.on} ${n.had} ${n.mayRecord}`)) {
      const { on, had, mayRecord } = same[0]!;
      const late = recordRefusal({ kind, occurredOn: on, note: "" }, masterJob, today) ?? "";
      add({ group: "milestone", kind, label, day: on, replaces: had, containers: same.map((n) => n.containerNumber), refusal: late || (mayRecord ? "" : refusal) });
    }
  }
  if (isImport) {
    const news = daysOf("Last Free Day").flatMap(([containerNumber, on]) => {
      const box = boxes.find((b) => b.containerNumber === containerNumber && b.shipments.length > 0);
      return box && (box.freeTime.lastFreeDayStated !== on || box.freeTimeDiffers.length > 0) ? [{ containerNumber, on, had: box.freeTime.lastFreeDayStated, mayRecord: box.mayRecord }] : [];
    });
    for (const same of grouped(news, (n) => `${n.on} ${n.had} ${n.mayRecord}`)) {
      const { on, had, mayRecord } = same[0]!;
      add({ group: "lastFreeDay", kind: "lastFreeDay", label: "Last free day", day: on, replaces: had, containers: same.map((n) => n.containerNumber), refusal: mayRecord ? "" : refusal });
    }
  }
  if (!otherMasterJob) {
    const hold = value("Customs Hold");
    if (hold) event("hold", labelOfKind("hold", masterJob), today, "", hold);
    const available = day("Available From");
    if (available) event("note", "Available from", today, "", `Available from ${czDay(available)}`);
  }
  const delivered = day("Delivered");
  if (delivered) add({ group: "notKept", kind: "delivered", label: labelOfKind("delivered", masterJob), day: delivered, refusal: "Each shipment is delivered by itself: record it on the shipment" });

  // Days out of their order are said on each, before anybody ticks them.
  for (const item of items) if (item.group === "milestone" && !item.refusal) item.refusal = readOrderRefusal(items.filter((i) => i.group === "milestone").map((i) => ({ ...i, containers: i.containers.filter((c) => item.containers.includes(c)) })), boxes, masterJob);
  for (const item of items) if (item.refusal) item.ticked = false;
  return { items, containersFound, otherMasterJob };
}

/**
 * The milestones in the order they can be written one after another, none of them out of order on the way: a day that
 * moves later goes after the later milestones are moved, any other in the order they happen.
 */
export function writeOrder<T extends Pick<MasterJobReadItem, "kind" | "day" | "replaces">>(milestones: readonly T[]): T[] {
  const at = (i: T) => BOX_KINDS.indexOf(i.kind as BoxKind);
  const later = (i: T) => !!i.replaces && i.day > i.replaces;
  return [...milestones.filter(later).sort((a, b) => at(b) - at(a)), ...milestones.filter((i) => !later(i)).sort((a, b) => at(a) - at(b))];
}
