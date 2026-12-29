// "Rolled" and "sailed" customer notices of a Co-Loading sailing (Council Outlay 14, C6): after a
// departure, or after shipments were moved on to a later sailing, one list says which customers
// were told and records the rest together. It is the shipment's own customer-notice record
// (lib/customerNotice): the app sends nothing, it keeps the user's word. Pure.

import { toldWhen } from "./customerNotice";

export type SailingNoticeKind = "sailed" | "rolled";
export const isSailingNoticeKind = (kind: unknown): kind is SailingNoticeKind => kind === "sailed" || kind === "rolled";
export const NOTICE_NOTE_MAX = 500;
export const NOTICE_AT_ONCE_MAX = 200;

export interface NoticeLink {
  shipmentId: string;
  jobNumber: string;
  customer: string;
  status: string;
  linkedAt: Date;
  /** Null while the shipment is on the sailing. */
  removedAt: Date | null;
  removedReason: string;
  removedNote: string;
  /** Where it stands in the box, as marked (lib/coLoadingLoadState); left out reads as loaded, as before the marks. */
  loadState?: string;
  /** The shipment's customer in the Customer Database, for the Communication log; null or left out when it has none. */
  customerId?: string | null;
  /** Where a moved shipment went: "WEEK 52"; "" when not known. */
  movedTo: string;
  /** Of a moved shipment: the sailing it is on by now, and since when (sailingsNowOf); left out when it is on none. */
  onNow?: SailingNow;
}

/** The sailing a shipment is on now: "WEEK 53", and the moment it got there. */
export interface SailingNow {
  name: string;
  since: Date;
}

/** A link that tells where a shipment stands: its live one, or one it was moved on from. */
export interface StandingLink {
  shipmentId: string;
  sailingId: string;
  linkedAt: Date;
  /** Null for the live one. */
  removedAt: Date | null;
  movedToSailingId: string | null;
  vessel: string;
  voyage: string;
}

/**
 * The sailing each of these shipments is on now, by shipment; one on none is left out. It got there by its last move,
 * or, when that one went elsewhere, on the day it was linked by hand.
 */
export function sailingsNowOf(links: readonly StandingLink[]): Map<string, SailingNow> {
  const byShipment = new Map<string, StandingLink[]>();
  for (const l of links) byShipment.set(l.shipmentId, [...(byShipment.get(l.shipmentId) ?? []), l]);
  const out = new Map<string, SailingNow>();
  for (const live of links.filter((l) => l.removedAt === null)) {
    const last = lastMoveOf(byShipment.get(live.shipmentId)!);
    out.set(live.shipmentId, { name: [live.vessel, live.voyage].filter(Boolean).join(" "), since: last?.movedToSailingId === live.sailingId ? last.removedAt! : live.linkedAt });
  }
  return out;
}

const lastMoveOf = (links: readonly StandingLink[]): StandingLink | undefined => links.filter((l) => l.removedAt !== null).sort((a, b) => b.removedAt!.getTime() - a.removedAt!.getTime())[0];

/**
 * Since when a notice of this kind on one shipment says the same thing again: "sailed" since it is on its sailing,
 * "rolled" since its last move. Null - any earlier one does - when it is on no sailing, or was never moved.
 */
export function sameThingSince(kind: SailingNoticeKind, links: readonly StandingLink[]): Date | null {
  if (kind === "sailed") return links.find((l) => l.removedAt === null)?.linkedAt ?? null;
  const last = lastMoveOf(links);
  return last ? ([...sailingsNowOf(links).values()][0]?.since ?? last.removedAt) : null;
}

export interface ToldNotice {
  shipmentId: string;
  toldAt: Date;
  toldByName: string;
  channel: string;
}

export interface NoticeRow {
  shipmentId: string;
  jobNumber: string;
  customer: string;
  /** For a rolled shipment: where it went and why, and when it was moved (ISO). */
  movedTo?: string;
  reason?: string;
  movedAt?: string;
  /** Who told the customer, how and when (ISO); null while nobody has. */
  told: { at: string; byName: string; channel: string } | null;
}

/** The latest - or the first - notice of a shipment made at or after `since`: telling counts only once the thing has happened. */
const toldSince = (notices: readonly ToldNotice[], shipmentId: string, since: Date, which: "latest" | "first"): NoticeRow["told"] => {
  const found = notices.filter((n) => n.shipmentId === shipmentId && n.toldAt.getTime() >= since.getTime()).sort((a, b) => (which === "latest" ? b.toldAt.getTime() - a.toldAt.getTime() : a.toldAt.getTime() - b.toldAt.getTime()))[0];
  return found ? { at: found.toldAt.toISOString(), byName: found.toldByName, channel: found.channel } : null;
};

/**
 * The shipments on the sailing whose customers are told it has sailed: the ones marked Loaded (Owl
 * Council 2, L1) - not a cancelled one, and not one marked Short-shipped or not marked at all: its
 * cargo did not sail, or nobody has said that it did. With who told its customer since it was
 * linked. By job number.
 */
export function sailedRows(links: readonly NoticeLink[], notices: readonly ToldNotice[], cancelledStatus: string): NoticeRow[] {
  return links
    .filter((l) => l.removedAt === null && l.status !== cancelledStatus && (l.loadState ?? "loaded") === "loaded")
    .map((l) => ({ shipmentId: l.shipmentId, jobNumber: l.jobNumber, customer: l.customer, told: toldSince(notices, l.shipmentId, l.linkedAt, "latest") }))
    .sort((a, b) => a.jobNumber.localeCompare(b.jobNumber));
}

/**
 * The shipments moved on from this sailing to another, each once - by its last move - with who told
 * its customer since that move. The last moved first. One that is back on this sailing is left out.
 *
 * One moved on again since (`onNow`) is listed with the sailing it is on now, and is to be told again:
 * a customer told of the first move does not know of the second. Told on either sailing's list, they are
 * told on both: they know where the cargo is now. The first notice since then, not the latest: a move is
 * recorded as told once (record).
 */
export function rolledRows(links: readonly NoticeLink[], notices: readonly ToldNotice[], cancelledStatus: string): NoticeRow[] {
  // A shipment that came back and is on this sailing now was not rolled from it: it sails with it.
  const here = new Set(links.filter((l) => l.removedAt === null).map((l) => l.shipmentId));
  const last = new Map<string, NoticeLink>();
  for (const l of links) {
    if (l.removedAt === null || l.removedReason !== "moved" || l.status === cancelledStatus || here.has(l.shipmentId)) continue;
    const seen = last.get(l.shipmentId);
    if (!seen || seen.removedAt!.getTime() < l.removedAt.getTime()) last.set(l.shipmentId, l);
  }
  const movedAt = (l: NoticeLink) => (l.onNow && l.onNow.since.getTime() > l.removedAt!.getTime() ? l.onNow.since : l.removedAt!);
  return [...last.values()]
    .sort((a, b) => movedAt(b).getTime() - movedAt(a).getTime())
    .map((l) => ({
      shipmentId: l.shipmentId,
      jobNumber: l.jobNumber,
      customer: l.customer,
      movedTo: l.onNow?.name || l.movedTo,
      reason: l.removedNote,
      movedAt: movedAt(l).toISOString(),
      told: toldSince(notices, l.shipmentId, movedAt(l), "first"),
    }));
}

/**
 * How many customers of a sailing are still to tell (the board's mark, Owl Council 2, S2): those of
 * the shipments rolled on from it, and - once it has left - those of the shipments that sailed.
 */
export function notToldCount(links: readonly NoticeLink[], told: { sailed: readonly ToldNotice[]; rolled: readonly ToldNotice[] }, hasSailed: boolean, cancelledStatus: string): number {
  const open = (rows: readonly NoticeRow[]) => rows.filter((r) => r.told === null).length;
  return (hasSailed ? open(sailedRows(links, told.sailed, cancelledStatus)) : 0) + open(rolledRows(links, told.rolled, cancelledStatus));
}

/** Why these shipments cannot be recorded as told, or null: each must be on the list of that kind. `links`, the sailing's own, name the ones that are not. */
export function recordRefusal(shipmentIds: readonly string[], rows: readonly NoticeRow[], kind: SailingNoticeKind, links: readonly Pick<NoticeLink, "shipmentId" | "jobNumber">[] = []): string | null {
  if (shipmentIds.length === 0) return "Tick the shipments whose customers were told.";
  if (shipmentIds.length > NOTICE_AT_ONCE_MAX) return `At most ${NOTICE_AT_ONCE_MAX} shipments at once.`;
  const known = new Set(rows.map((r) => r.shipmentId));
  const gone = shipmentIds.filter((id) => !known.has(id));
  if (gone.length === 0) return null;
  const names = [...new Set(gone.map((id) => links.find((l) => l.shipmentId === id)?.jobNumber || "A ticked shipment"))].join(", ");
  const why = kind === "sailed" ? "taken off the sailing, cancelled or not marked Loaded now" : "back on this sailing, taken off or cancelled";
  return `${names}: no longer on this list (${why}). Nothing was recorded: read the list again.`;
}

/** What the list showed of a ticked shipment when its customer was recorded as told: who had told them (`told.at`), and when it was moved. */
export interface SeenRow {
  shipmentId: string;
  toldAt?: string;
  movedAt?: string;
}

/**
 * Why a recording judged on what the list showed (`seen`) is refused, or null: a customer told that the cargo sailed by
 * somebody the list did not show yet, or a shipment moved on again since. One told of a roll already is not refused here:
 * it gets no second notice (record).
 */
export function changedSinceSeen(shipmentIds: readonly string[], rows: readonly NoticeRow[], kind: SailingNoticeKind, seen: readonly SeenRow[]): string | null {
  const shown = new Map(seen.map((s) => [s.shipmentId, s]));
  const asked = rows.filter((r) => shipmentIds.includes(r.shipmentId) && shown.has(r.shipmentId));
  const name = (r: NoticeRow) => r.jobNumber || "A ticked shipment";
  if (kind === "rolled") {
    const moved = asked.filter((r) => r.movedAt !== (shown.get(r.shipmentId)!.movedAt ?? r.movedAt));
    return moved.length === 0 ? null : `${moved.map(name).join(", ")}: moved on again since the list was read. Nothing was recorded: read the list again.`;
  }
  const told = asked.filter((r) => r.told && r.told.at !== shown.get(r.shipmentId)!.toldAt);
  if (told.length === 0) return null;
  return `The customer was told already. ${told.map((r) => `${name(r)}: ${r.told!.byName || "somebody"}, ${toldWhen(new Date(r.told!.at))}`).join("; ")}. Nothing was recorded: record it again if you told them once more.`;
}

/** What the notice says on the shipment's own record: "Sailed on WEEK 51", "Rolled from WEEK 51 to WEEK 52: Box full". */
export function noticeSubject(kind: SailingNoticeKind, sailingName: string, row: Pick<NoticeRow, "movedTo" | "reason">): string {
  if (kind === "sailed") return `Sailed on ${sailingName}`;
  return `Rolled from ${sailingName}${row.movedTo ? ` to ${row.movedTo}` : ""}${row.reason ? `: ${row.reason}` : ""}`.slice(0, 500);
}
