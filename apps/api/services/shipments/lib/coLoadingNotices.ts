// "Rolled" and "sailed" customer notices of a Co-Loading sailing (Council Outlay 14, C6): after a
// departure, or after shipments were moved on to a later sailing, one list says which customers
// were told and records the rest together. It is the shipment's own customer-notice record
// (lib/customerNotice): the app sends nothing, it keeps the user's word. Pure.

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
 * The first notice since the move, not the latest: a move is recorded as told once (record), so a later
 * one is about a later move, from the sailing it went to. A customer told only of the later move counts
 * as told here too: they know where the cargo is now.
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
  return [...last.values()]
    .sort((a, b) => b.removedAt!.getTime() - a.removedAt!.getTime())
    .map((l) => ({
      shipmentId: l.shipmentId,
      jobNumber: l.jobNumber,
      customer: l.customer,
      movedTo: l.movedTo,
      reason: l.removedNote,
      movedAt: l.removedAt!.toISOString(),
      told: toldSince(notices, l.shipmentId, l.removedAt!, "first"),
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

/** What the notice says on the shipment's own record: "Sailed on WEEK 51", "Rolled from WEEK 51 to WEEK 52: Box full". */
export function noticeSubject(kind: SailingNoticeKind, sailingName: string, row: Pick<NoticeRow, "movedTo" | "reason">): string {
  if (kind === "sailed") return `Sailed on ${sailingName}`;
  return `Rolled from ${sailingName}${row.movedTo ? ` to ${row.movedTo}` : ""}${row.reason ? `: ${row.reason}` : ""}`.slice(0, 500);
}
