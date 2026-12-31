import type { MasterJobBoxFreeTime, MasterJobBoxMilestone } from "../interfaces/interfaces";
import { TRACKING_KINDS, czDay, labelOfKind, type JobMode } from "./trackingEvents";

// A master job's containers on its Tracking tab (Council Outlay 17, B1 and B2). What happened to a container and its free
// time are kept on the shipments in it (D13); the master job reads them there and writes them on all at once. Pure.

/** In the order they happen. None sets a date of the shipment, so the master job's own people may record them (D14). */
export const BOX_KINDS = ["discharged", "terminal_out", "hub_arrived", "empty_returned"] as const satisfies readonly (keyof typeof TRACKING_KINDS)[];
export type BoxKind = (typeof BOX_KINDS)[number];
export const isBoxKind = (kind: string): kind is BoxKind => (BOX_KINDS as readonly string[]).includes(kind);

export interface BoxEvent {
  id: string;
  shipmentId: string;
  containerNumber: string;
  kind: string;
  occurredOn: string;
  source: string;
  recordedById: string | null;
  effect: string;
  createdAt: Date;
}

/** A shipment in a container, with how many containers it has. */
export interface BoxHouse {
  id: string;
  jobNumber: string;
  containerCount: number;
}

const stands = (e: BoxEvent) => e.effect !== "dismissed" && e.effect !== "proposed";

/**
 * What a shipment says of this container, the earliest first, as its own free time clock reads it: what names the
 * container, else what names none.
 */
function saidOf<E extends BoxEvent>(house: BoxHouse, events: readonly E[], kind: string, containerNumber: string): E[] {
  const ofKind = events.filter((e) => e.shipmentId === house.id && e.kind === kind && stands(e)).sort((a, b) => a.occurredOn.localeCompare(b.occurredOn));
  const own = ofKind.filter((e) => e.containerNumber === containerNumber);
  return own.length > 0 ? own : ofKind.filter((e) => !e.containerNumber);
}

/** The events that are about this container alone, to change or take back: on a shipment of one container also those that name none. */
export const eventsOfBox = <E extends BoxEvent>(house: BoxHouse, events: readonly E[], kind: string, containerNumber: string): E[] =>
  events.filter((e) => e.shipmentId === house.id && e.kind === kind && stands(e) && (e.containerNumber === containerNumber || (!e.containerNumber && house.containerCount === 1)));

/** A container's milestone: the day recorded on the master job last, else the earliest a shipment has, and who says otherwise. */
export function boxMilestone(kind: BoxKind, containerNumber: string, houses: readonly BoxHouse[], events: readonly BoxEvent[], nameOf: (id: string) => string, mode: JobMode): MasterJobBoxMilestone {
  const said = houses.map((house) => ({ jobNumber: house.jobNumber, event: saidOf(house, events, kind, containerNumber)[0] }));
  const found = said.flatMap((s) => s.event ?? []);
  const ofMaster = found.filter((e) => e.source === "master_job").sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const chosen = ofMaster[0] ?? [...found].sort((a, b) => a.occurredOn.localeCompare(b.occurredOn))[0];
  const day = chosen?.occurredOn ?? "";
  return {
    kind,
    label: labelOfKind(kind, mode),
    day,
    by: chosen?.recordedById ? nameOf(chosen.recordedById) : "",
    differs: said.filter((s) => (s.event?.occurredOn ?? "") !== day).map((s) => ({ jobNumber: s.jobNumber, day: s.event?.occurredOn ?? "" })),
  };
}

interface FreeTimeRow {
  freeTimeDays: number | null;
  freeTimeFrom: string;
  lastFreeDay: string | null;
}

const toFreeTime = (r: FreeTimeRow): MasterJobBoxFreeTime => ({ freeTimeDays: r.freeTimeDays, freeTimeFrom: r.freeTimeFrom, lastFreeDayStated: r.lastFreeDay ?? "" });
export const sameFreeTime = (a: MasterJobBoxFreeTime, b: MasterJobBoxFreeTime): boolean =>
  a.freeTimeDays === b.freeTimeDays && a.lastFreeDayStated === b.lastFreeDayStated && (a.freeTimeDays === null || a.freeTimeFrom === b.freeTimeFrom);
export const hasFreeTime = (r: FreeTimeRow): boolean => r.freeTimeDays !== null || !!r.lastFreeDay;

/**
 * The free time of a container whose number was typed again on another of the shipment's rows, onto that row: it is the
 * same container (K-11j). Only from a row left without a number or gone, onto one with no free time. `clear`: the row
 * without a number it goes off; null when that is gone.
 */
export function movedFreeTime<R extends FreeTimeRow & { id: string; containerNumber: string }>(before: readonly R[], after: readonly R[]): { from: R; to: string; clear: string | null }[] {
  return after.flatMap((row) => {
    if (!row.containerNumber || hasFreeTime(row)) return [];
    const from = before.find((b) => b.containerNumber === row.containerNumber && hasFreeTime(b));
    if (!from || from.id === row.id) return [];
    const left = after.find((r) => r.id === from.id);
    return left?.containerNumber ? [] : [{ from, to: row.id, clear: left?.id ?? null }];
  });
}

/** One free time of a container from its shipments' (D15): a day the carrier stated before a count, the earliest or the shortest first. */
export function boxFreeTime(rows: readonly (FreeTimeRow & { jobNumber: string })[]): { freeTime: MasterJobBoxFreeTime; differs: string[] } {
  const rank = (r: FreeTimeRow) => `${r.lastFreeDay ?? "9999-99-99"} ${String(r.freeTimeDays ?? 999).padStart(3, "0")}`;
  const [first] = rows.filter(hasFreeTime).sort((a, b) => rank(a).localeCompare(rank(b)));
  const freeTime = toFreeTime(first ?? { freeTimeDays: null, freeTimeFrom: "discharge", lastFreeDay: null });
  return { freeTime, differs: rows.filter((r) => !sameFreeTime(toFreeTime(r), freeTime)).map((r) => r.jobNumber) };
}

export const freeTimeText = (f: Omit<FreeTimeRow, "lastFreeDay"> & { lastFreeDay: string | null }): string =>
  [f.freeTimeDays !== null ? `${f.freeTimeDays} d from ${f.freeTimeFrom === "gate_out" ? "leaving the terminal" : "discharge"}` : "", f.lastFreeDay ? `carrier's date ${f.lastFreeDay}` : ""].filter(Boolean).join(", ");

/** Why a day would put a container's milestones out of their order, or null. `days`: the days it has. */
export function orderRefusal(kind: BoxKind, day: string, days: Readonly<Partial<Record<BoxKind, string>>>, containerNumber: string, mode: JobMode): string | null {
  const at = BOX_KINDS.indexOf(kind);
  const wrong = BOX_KINDS.find((other, i) => !!days[other] && (i < at ? day < days[other]! : i > at && day > days[other]!));
  if (!wrong) return null;
  const [name, otherName] = [labelOfKind(kind, mode), labelOfKind(wrong, mode)];
  return `${containerNumber}: ${name} ${czDay(day)} can't be ${BOX_KINDS.indexOf(wrong) < at ? "before" : "after"} ${otherName} ${czDay(days[wrong]!)}`;
}

/** Whether each container of a shipment has it: only then is the shipment's own checklist tick true. */
export const everyBoxHas = (numbers: readonly string[], events: readonly BoxEvent[], shipmentId: string, kind: string): boolean => {
  const own = events.filter((e) => e.shipmentId === shipmentId && e.kind === kind && stands(e));
  return own.some((e) => !e.containerNumber) || (numbers.length > 0 && numbers.every((n) => own.some((e) => e.containerNumber === n)));
};
