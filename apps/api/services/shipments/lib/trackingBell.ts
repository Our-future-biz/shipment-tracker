// What the bell says about a shipment's dates (Council Outlay 8, D10): a planned date that moved,
// a date a source proposes, and what the customer was told that no longer holds. Pure, so it is
// unit-tested. One line per shipment per day, however often the date was saved that day, and one per
// master job when the same is said of several of its shipments (Council Outlay 17, S8).

import { businessDay } from "../../../lib/businessDate";
import type { TrackingBellNotice } from "../interfaces/interfaces";
import { TRACKING_KINDS, isTrackingKind, SOURCE_LABELS, type TrackingSource } from "./trackingEvents";
import { toldDifferences, type ToldDifference } from "./customerNotice";
import { SALES_TOLD_FROM_DAYS } from "./trackingThresholds";

/** The planned dates a move of which is news. */
export const BELL_DATE_FIELDS = ["estimatedDeparture", "estimatedArrival", "etaWarehouse", "plannedDeliveryDate"] as const;

const LABEL: Record<string, string> = {
  estimatedDeparture: "ETD",
  estimatedArrival: "ETA",
  etaWarehouse: "ETA warehouse",
  plannedDeliveryDate: "Delivery",
};

const czDay = (day: string | null) => (day ? `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}` : "no date");
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const isDay = (v: string | null): v is string => !!v && /^\d{4}-\d{2}-\d{2}/.test(v);

export interface DateMovedRow {
  id: string;
  shipmentId: string;
  jobNumber: string;
  field: string;
  oldValue: string | null;
  newValue: string | null;
  changedAt: Date;
  userId: string;
  /** The reader is this shipment's Person in Charge or Holiday Cover, rather than only its sales person. */
  ownShipment: boolean;
  readAt: Date | null;
}

/**
 * The day each row moved its date from: what it held before or, for a date filled in again after it
 * was cleared, the last day known of it. Null for a first filling-in.
 */
function daysMovedFrom(rows: readonly DateMovedRow[]): Map<DateMovedRow, string | null> {
  const from = new Map<DateMovedRow, string | null>();
  const lastKnown = new Map<string, string>();
  for (const row of [...rows].reverse()) {
    const date = `${row.shipmentId}:${row.field}`;
    from.set(row, isDay(row.oldValue) ? row.oldValue.slice(0, 10) : (lastKnown.get(date) ?? null));
    const known = isDay(row.newValue) ? row.newValue : row.oldValue;
    if (isDay(known)) lastKnown.set(date, known.slice(0, 10));
  }
  return from;
}

/**
 * The moves worth a line, newest first (`rows` are read so). A line says every date of the shipment
 * that moved that day, by one save or several: from the first day it had to the last. A date put back
 * where it was, or cleared and left so, says nothing. The sales person hears only of a big move, or
 * once the customer was told a date. The reader's own change is no news by itself: it says what the
 * date a colleague moved before it is now.
 */
export function datesMovedNotices(rows: readonly DateMovedRow[], names: ReadonlyMap<string, string>, toldShipments: ReadonlySet<string>, readerId?: string): TrackingBellNotice[] {
  const movedFrom = daysMovedFrom(rows);
  // Each date's day: its newest row, the row it was left at, and what the oldest that moved it moved it from.
  const days = new Map<string, { once: string; row: DateMovedRow; last: DateMovedRow; from: string | null }>();
  // The reader's newest change of a date since the colleague's row read next.
  const ownSince = new Map<string, DateMovedRow>();
  for (const row of rows) {
    const field = `${row.shipmentId}:${row.field}`;
    if (row.userId === readerId) {
      if (!ownSince.has(field)) ownSince.set(field, row);
      continue;
    }
    const once = `${row.shipmentId}:${businessDay(row.changedAt)}`;
    const date = `${once}:${row.field}`;
    const from = movedFrom.get(row) ?? null;
    const day = days.get(date);
    if (!day) days.set(date, { once, row, last: ownSince.get(field) ?? row, from });
    else if (from) day.from = from;
    ownSince.delete(field);
  }
  // `row`: the newest move told, which times the line.
  const lines = new Map<string, { row: DateMovedRow; moves: { field: string; text: string; by: string[] }[] }>();
  for (const { once, row, last, from } of days.values()) {
    if (!isDay(last.newValue)) continue;
    const to = last.newValue.slice(0, 10);
    if (!from || from === to) continue;
    if (!row.ownShipment && !toldShipments.has(row.shipmentId) && Math.abs(daysBetween(from, to)) < SALES_TOLD_FROM_DAYS) continue;
    const move = { field: row.field, text: `${czDay(from)} → ${czDay(to)}`, by: [row, last].map((r) => names.get(r.userId) ?? "") };
    const line = lines.get(once);
    if (line) line.moves.push(move);
    else lines.set(once, { row, moves: [move] });
  }
  const order = (field: string) => (BELL_DATE_FIELDS as readonly string[]).indexOf(field);
  const label = (field: string) => LABEL[field] ?? field;
  return [...lines].map(([once, { row, moves }]) => {
    const sorted = [...moves].sort((a, b) => order(a.field) - order(b.field));
    const by = [...new Set(moves.flatMap((m) => m.by).filter(Boolean))].join(", ");
    return {
      key: `moved:${once}`,
      kind: "date_moved",
      shipmentId: row.shipmentId,
      shipmentIds: [row.shipmentId],
      jobNumber: row.jobNumber,
      // The bell's line is narrow: more than two are counted, the text names them.
      title: sorted.length > 2 ? `${sorted.length} dates moved` : `${sorted.map((m) => label(m.field)).join(", ")} moved`,
      text: sorted.length === 1 ? sorted[0]!.text : sorted.map((m) => `${label(m.field)} ${m.text}`).join(" · "),
      by,
      at: row.changedAt.toISOString(),
      unread: !row.readAt || row.changedAt > row.readAt,
    };
  });
}

export interface ProposedRow {
  id: string;
  shipmentId: string;
  jobNumber: string;
  kind: string;
  source: string;
  effectField: string;
  effectValue: string | null;
  occurredOn: string;
  createdAt: Date;
  readAt: Date | null;
}

const WORD_OF_FIELD: Record<string, string> = { actualDeparture: "ATD", actualArrival: "ATA", actualDeliveryDate: "Delivery date" };

/** A date a source reports, waiting for a person: stays until it is confirmed or dismissed. */
export const proposedNotices = (rows: readonly ProposedRow[]): TrackingBellNotice[] =>
  rows.map((row) => ({
    key: `proposed:${row.id}`,
    kind: "to_confirm",
    shipmentId: row.shipmentId,
    shipmentIds: [row.shipmentId],
    jobNumber: row.jobNumber,
    title: `${WORD_OF_FIELD[row.effectField] ?? "Date"} to confirm`,
    text: `${isTrackingKind(row.kind) ? TRACKING_KINDS[row.kind].label : row.kind} ${czDay(row.effectValue ?? row.occurredOn)}`,
    by: SOURCE_LABELS[row.source as TrackingSource] ?? "",
    at: row.createdAt.toISOString(),
    unread: !row.readAt || row.createdAt > row.readAt,
  }));

export interface ToldRow {
  shipmentId: string;
  jobNumber: string;
  noticeAt: Date;
  readAt: Date | null;
  /** The dates told. */
  etaPod: string | null;
  etaWarehouse: string | null;
  plannedDelivery: string | null;
  /** The dates as they stand. */
  estimatedArrival: string | null;
  actualArrival: string | null;
  etaWarehouseNow: string | null;
  warehouseReceivedDate: string | null;
  plannedDeliveryDate: string | null;
  actualDeliveryDate: string | null;
}

const describeDifference = (d: ToldDifference) => `${d.what}: told ${czDay(d.told)}, now ${czDay(d.now)}`;

/** The customer was told a date that has moved since. Stays until they are told again. */
export function notToldNotices(rows: readonly ToldRow[], lastChange: ReadonlyMap<string, Date>): TrackingBellNotice[] {
  return rows.flatMap((row) => {
    const differences = toldDifferences(row, { ...row, etaWarehouse: row.etaWarehouseNow });
    if (differences.length === 0) return [];
    // When the dates moved: without the log's word, the notice itself is the only time known.
    const at = differences.reduce<Date>((latest, d) => {
      const moved = lastChange.get(`${row.shipmentId}:${d.field}`);
      return moved && moved > latest ? moved : latest;
    }, row.noticeAt);
    return [{
      key: `not_told:${row.shipmentId}`,
      kind: "not_told" as const,
      shipmentId: row.shipmentId,
      shipmentIds: [row.shipmentId],
      jobNumber: row.jobNumber,
      title: "Customer not told",
      text: differences.map(describeDifference).join(" · "),
      by: "",
      at: at.toISOString(),
      unread: !row.readAt || at > row.readAt,
    }];
  });
}

/**
 * A vessel's new ETA is one line, not one for each shipment on it (S8): what is said of two or more shipments of one
 * master job in the same words - of a moved date also on the same day - is said once, under the master job's number.
 * A date to confirm stays its shipment's: it is decided there.
 */
export function onePerMasterJob(notices: readonly TrackingBellNotice[], masterJobs: ReadonlyMap<string, { id: string; mczNumber: string }>): TrackingBellNotice[] {
  const groups = new Map<string, TrackingBellNotice[]>();
  for (const n of notices) {
    const masterJob = n.kind === "to_confirm" ? undefined : masterJobs.get(n.shipmentId);
    const day = n.kind === "date_moved" ? businessDay(new Date(n.at)) : "";
    const key = masterJob ? JSON.stringify([n.kind, masterJob.id, day, n.title, n.text]) : n.key;
    groups.set(key, [...(groups.get(key) ?? []), n]);
  }
  return [...groups].map(([key, group]) => {
    const latest = group.reduce((a, b) => (b.at > a.at ? b : a));
    const masterJob = masterJobs.get(latest.shipmentId);
    if (group.length === 1 || !masterJob) return latest;
    return {
      ...latest,
      key: `master_job:${key}`,
      shipmentIds: group.map((n) => n.shipmentId),
      masterJobId: masterJob.id,
      jobNumber: masterJob.mczNumber,
      jobNumbers: group.map((n) => n.jobNumber),
      title: latest.kind === "not_told" ? "Customers not told" : latest.title,
      text: `${latest.text} · ${group.length} shipments`,
      by: [...new Set(group.map((n) => n.by).filter(Boolean))].join(", "),
      unread: group.some((n) => n.unread),
    };
  });
}
