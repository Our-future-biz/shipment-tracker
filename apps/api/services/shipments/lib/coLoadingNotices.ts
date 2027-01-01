// The customer notices of a Co-Loading sailing (Council Outlay 14, C6): after a
// departure, or after shipments were moved on to a later sailing, one list says which customers
// were told and records the rest together. It is the shipment's own customer-notice record
// (lib/customerNotice): the app sends nothing, it keeps the user's word. Pure.

import { toldWhen } from "./customerNotice";
import { shortReasonWords } from "./coLoadingAgentRecord";

/** What a sailing's customers are told: that it sailed, was rolled, was left behind (Council Outlay 19, S1), that the sailing's dates moved (S2), or that it is booked on it (S4). */
export type SailingNoticeKind = "sailed" | "rolled" | "left_behind" | "dates_changed" | "booking_confirmed";
export const SAILING_NOTICE_KINDS: readonly SailingNoticeKind[] = ["sailed", "rolled", "left_behind", "dates_changed", "booking_confirmed"];
export const isSailingNoticeKind = (kind: unknown): kind is SailingNoticeKind => SAILING_NOTICE_KINDS.includes(kind as SailingNoticeKind);
/** The notices that tell a customer when the cargo goes or comes: after one, a moved date is news. */
export const DATE_TELLING_KINDS: readonly string[] = ["status", "arrival_notice", "eta_change", "sailed", "rolled", "dates_changed", "booking_confirmed"];
/** Every kind the lists are worked out from, for one read. */
export const NOTICE_KINDS_READ: readonly string[] = [...new Set<string>([...SAILING_NOTICE_KINDS, ...DATE_TELLING_KINDS])];
/** From how many days a moved departure or arrival is told again (D2). */
export const SLIP_DAYS = 3;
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
  /** When it was marked so, and - Short-shipped - why (lib/coLoadingAgentRecord). */
  loadStateAt?: Date | null;
  shortReason?: string;
  shortNote?: string;
  /** How many of its colli went in the box, of one loaded in part; null or left out when all did. */
  loadedColli?: number | null;
  /** The shipment's own ETA, and its ATA once it has arrived. */
  estimatedArrival?: string | null;
  actualArrival?: string | null;
  /** The shipment's customer in the Customer Database, for the Communication log; null or left out when it has none. */
  customerId?: string | null;
  /** Its consignee, who is told in place of a customer that is an overseas agent. */
  consignee?: string;
  consigneeId?: string | null;
  /** Put on the sailing since booking confirmations are kept, and not by a move: its customer is to get one (Council Outlay 19, S4). */
  toConfirm?: boolean;
  /** Where a moved shipment went: "WEEK 52"; "" when not known. */
  movedTo: string;
  /** Of a shipment moved on or taken off: the sailing it is on by now, and since when (sailingsNowOf); left out when it is on none. */
  onNow?: SailingNow;
}

/** The sailing a shipment is on now: "WEEK 53", and the moment it got there. */
export interface SailingNow {
  name: string;
  since: Date;
  /** Linked there by hand with its booking to confirm, not moved there: its customer learns of it from that confirmation. */
  booked?: true;
}

/** A link that tells where a shipment stands: its live one, or one it was moved on or taken off from. */
export interface StandingLink {
  shipmentId: string;
  sailingId: string;
  linkedAt: Date;
  /** Null for the live one. */
  removedAt: Date | null;
  movedToSailingId: string | null;
  /** TAKEN_OFF for one taken off by hand; left out: moved on. */
  removedReason?: string;
  vessel: string;
  voyage: string;
  /** Its booking is to be confirmed to the customer (NoticeLink.toConfirm). */
  toConfirm?: boolean;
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
    const moved = last?.movedToSailingId === live.sailingId;
    out.set(live.shipmentId, { name: [live.vessel, live.voyage].filter(Boolean).join(" "), since: moved ? last!.removedAt! : live.linkedAt, ...(!moved && live.toConfirm ? { booked: true as const } : {}) });
  }
  return out;
}

const lastOf = (links: readonly StandingLink[]): StandingLink | undefined => links.filter((l) => l.removedAt !== null).sort((a, b) => b.removedAt!.getTime() - a.removedAt!.getTime())[0];
const lastMoveOf = (links: readonly StandingLink[]): StandingLink | undefined => lastOf(links.filter((l) => l.removedReason !== TAKEN_OFF));

/**
 * Since when a notice of this kind on one shipment says the same thing again: "sailed", "left behind", "dates changed" and "booking confirmed" since it is on its sailing,
 * "rolled" since its last move, or since it was taken off by hand when it is on none. Null - any earlier one does - when it is on no sailing, or was never moved.
 */
export function sameThingSince(kind: SailingNoticeKind, links: readonly StandingLink[]): Date | null {
  if (kind !== "rolled") return links.find((l) => l.removedAt === null)?.linkedAt ?? null;
  const last = links.some((l) => l.removedAt === null) ? lastMoveOf(links) : lastOf(links);
  return last ? ([...sailingsNowOf(links).values()][0]?.since ?? last.removedAt) : null;
}

/** Off the sailing with a customer to tell of it: put on another one, or sent to the waiting list as the sailing was cancelled (Council Outlay 19, K14). */
export const MOVED_ON: readonly string[] = ["moved", "cancelled"];
export const movedOn = (removedReason: string): boolean => MOVED_ON.includes(removedReason);
/** Taken off the sailing by hand, and put on no other with it: its customer is told only if they knew of this sailing (takenOffRows). */
export const TAKEN_OFF = "removed";

export interface ToldNotice {
  shipmentId: string;
  toldAt: Date;
  toldByName: string;
  channel: string;
  /** Needed for the dates told (datesChangedRows): what was told, the ETA it gave, and its subject. */
  kind?: string;
  etaPod?: string | null;
  subject?: string;
}

/** What moved of what a customer was told, in words of the app: the day told and the day now. */
export interface MovedDate {
  what: "Departure" | "ETA";
  told: string;
  now: string;
}

export interface NoticeRow {
  shipmentId: string;
  jobNumber: string;
  customer: string;
  /** For a rolled shipment: where it went and why, and when it was moved (ISO). */
  movedTo?: string;
  reason?: string;
  movedAt?: string;
  /** Its sailing was cancelled and it went to the waiting list: `movedTo` is the sailing it is on since, "" while it waits. */
  sailingCancelled?: true;
  /** It was taken off by hand after its customer was told of this sailing: `movedTo` is the sailing it is on since, "" while it waits. */
  takenOff?: true;
  /** For changed dates: what moved since the customer was told. `movedAt` is then the sailing's last change of departure. */
  moved?: MovedDate[];
  /** For bookings: nobody has confirmed it yet and it is to be - only while cargo can still come in. */
  due?: boolean;
  /** For changed dates told already: what was told, as recorded. */
  toldWhat?: string;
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
 * told on both: they know where the cargo is now. One whose sailing was cancelled is told once of that, and so is one taken
 * off the sailing it was moved to; the sailing it is put on later has its own booking to confirm. The first notice since then, not the latest: a move is
 * recorded as told once (record).
 */
export function rolledRows(links: readonly NoticeLink[], notices: readonly ToldNotice[], cancelledStatus: string): NoticeRow[] {
  // A shipment that came back and is on this sailing now was not rolled from it: it sails with it.
  const here = new Set(links.filter((l) => l.removedAt === null).map((l) => l.shipmentId));
  const last = new Map<string, NoticeLink>();
  for (const l of links) {
    if (l.removedAt === null || !movedOn(l.removedReason) || l.status === cancelledStatus || here.has(l.shipmentId)) continue;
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
      ...(l.removedReason === "cancelled" ? { sailingCancelled: true as const } : {}),
      told: toldSince(notices, l.shipmentId, l.removedReason === "cancelled" || l.onNow?.booked ? l.removedAt! : movedAt(l), "first"),
    }));
}

/**
 * The shipments taken off this sailing by hand whose customers believe they are on it: the last thing they were told before
 * was that it is booked on it, moved to it, goes on other dates or sailed with it. Not one told it was left behind: they wait
 * for another sailing already. One put back on it is left out. Told since it was taken off - of that, or of the sailing it is on by now.
 */
export function takenOffRows(links: readonly NoticeLink[], notices: readonly ToldNotice[], cancelledStatus: string): NoticeRow[] {
  const byShipment = new Map<string, NoticeLink[]>();
  for (const l of links) byShipment.set(l.shipmentId, [...(byShipment.get(l.shipmentId) ?? []), l]);
  const ofSailings = notices.filter((n) => isSailingNoticeKind(n.kind));
  const rows: NoticeRow[] = [];
  for (const own of byShipment.values()) {
    if (own.some((l) => l.removedAt === null)) continue;
    const last = own.reduce((a, b) => (b.removedAt!.getTime() > a.removedAt!.getTime() ? b : a));
    if (last.removedReason !== TAKEN_OFF || last.status === cancelledStatus) continue;
    const before = ofSailings.filter((n) => n.shipmentId === last.shipmentId && n.toldAt.getTime() < last.removedAt!.getTime()).sort((a, b) => b.toldAt.getTime() - a.toldAt.getTime())[0];
    const here = (at: Date) => own.some((l) => l.linkedAt.getTime() <= at.getTime() && at.getTime() < l.removedAt!.getTime());
    if (!before || before.kind === "left_behind" || !here(before.toldAt)) continue;
    const since = last.onNow && last.onNow.since.getTime() > last.removedAt!.getTime() ? last.onNow.since : last.removedAt!;
    rows.push({
      shipmentId: last.shipmentId,
      jobNumber: last.jobNumber,
      customer: last.customer,
      movedTo: last.onNow?.name ?? "",
      reason: last.removedNote,
      movedAt: since.toISOString(),
      takenOff: true,
      told: toldSince(ofSailings, last.shipmentId, last.removedAt!, "first"),
    });
  }
  return rows;
}

/** The list "rolled" is recorded from: those moved on, and those taken off by hand, each shipment once. The last one first. */
function rolledOrTakenOff(links: readonly NoticeLink[], notices: readonly ToldNotice[], cancelledStatus: string): NoticeRow[] {
  const off = takenOffRows(links, notices, cancelledStatus);
  const moved = rolledRows(links, notices.filter((n) => n.kind === "rolled"), cancelledStatus).filter((r) => !off.some((o) => o.shipmentId === r.shipmentId));
  return [...off, ...moved].sort((a, b) => b.movedAt!.localeCompare(a.movedAt!));
}

/**
 * The shipments left behind (Council Outlay 19, S1): on the sailing and marked Short-shipped, with why - their customers
 * wait for cargo that did not go. Told since it was marked so. By job number. One moved on is on "rolled" instead.
 */
export function leftBehindRows(links: readonly NoticeLink[], notices: readonly ToldNotice[], cancelledStatus: string): NoticeRow[] {
  return links
    .filter((l) => l.removedAt === null && l.status !== cancelledStatus && l.loadState === "short_shipped")
    .map((l) => ({
      shipmentId: l.shipmentId,
      jobNumber: l.jobNumber,
      customer: l.customer,
      reason: shortReasonWords(l.shortReason ?? "", l.shortNote ?? ""),
      told: toldSince(notices, l.shipmentId, l.loadStateAt ?? l.linkedAt, "first"),
    }))
    .sort((a, b) => a.jobNumber.localeCompare(b.jobNumber));
}

/** A kept change of the sailing's departure date; "" is none. */
export interface DepartureChange {
  from: string;
  to: string;
  changedAt: Date;
}

/** The sailing's departure, as it is and as it was. */
export interface SailingDates {
  departureDate: string | null;
  hasSailed: boolean;
  changes: readonly DepartureChange[];
  /** The ETA a message for this sailing gives a shipment newly on it: its Master Job's, else the one worked out from the transit days; null or left out when neither is known. */
  eta?: string | null;
  /** Its cut-off has passed: a booking not confirmed by then is no longer waited for. Left out: it has not. */
  cutoffPassed?: boolean;
}

/** The departure date as it stood at a moment: what the first change after it replaced, else today's. */
export function departureAt(dates: Pick<SailingDates, "departureDate" | "changes">, at: Date): string | null {
  const next = dates.changes.filter((c) => c.changedAt.getTime() > at.getTime()).sort((a, b) => a.changedAt.getTime() - b.changedAt.getTime())[0];
  return (next ? next.from : dates.departureDate) || null;
}

/** The messages that give the sailing's ETA, not the shipment's own: that one may still be the old sailing's (web customerMessages messageArrival). */
const BY_SAILING_ETA: readonly string[] = ["booking_confirmed", "rolled", "dates_changed"];

const slipped = (told: string | null | undefined, now: string | null | undefined): boolean =>
  !!told && !!now && Math.abs(Date.parse(`${now}T00:00:00Z`) - Date.parse(`${told}T00:00:00Z`)) >= SLIP_DAYS * 86_400_000;

/**
 * The shipments on the sailing whose customer was told a date that has moved by SLIP_DAYS or more since (Council Outlay 19,
 * S2), measured from the last time they were told, so small moves add up. The departure as the sailing's record of changes
 * keeps it; the ETA as the notice and the shipment hold it, until the shipment has arrived - but where the sailing's own ETA
 * was told, and still stands, a shipment that holds another is no news; and with a moved departure the sailing's new one is given. Only a customer told since the shipment was linked: nobody else
 * knows this sailing's dates. Left out: cancelled and Short-shipped ones, and - once it has sailed - a Loaded one whose
 * customer is still to be told that: "sailed" tells the day. One told of its last change stays listed as told.
 */
export function datesChangedRows(links: readonly NoticeLink[], notices: readonly ToldNotice[], dates: SailingDates, cancelledStatus: string): NoticeRow[] {
  const lastChange = [...dates.changes].sort((a, b) => b.changedAt.getTime() - a.changedAt.getTime())[0];
  const rows: NoticeRow[] = [];
  for (const l of links) {
    if (l.removedAt !== null || l.status === cancelledStatus || l.loadState === "short_shipped") continue;
    const own = notices.filter((n) => n.shipmentId === l.shipmentId && n.toldAt.getTime() >= l.linkedAt.getTime()).sort((a, b) => b.toldAt.getTime() - a.toldAt.getTime());
    const last = own.find((n) => DATE_TELLING_KINDS.includes(n.kind ?? ""));
    if (!last) continue;
    const was = departureAt(dates, last.toldAt);
    const moved: MovedDate[] = [];
    const leaves = !l.actualArrival && slipped(was, dates.departureDate);
    if (leaves) moved.push({ what: "Departure", told: was!, now: dates.departureDate! });
    const eta = (leaves ? dates.eta : null) ?? l.estimatedArrival;
    const stands = !leaves && !!dates.eta && !!last.etaPod && BY_SAILING_ETA.includes(last.kind ?? "") && !slipped(last.etaPod, dates.eta);
    if (!l.actualArrival && !stands && slipped(last.etaPod, eta)) moved.push({ what: "ETA", told: last.etaPod!, now: eta! });
    const row = { shipmentId: l.shipmentId, jobNumber: l.jobNumber, customer: l.customer, ...(lastChange ? { movedAt: lastChange.changedAt.toISOString() } : {}) };
    if (moved.length > 0) {
      if (dates.hasSailed && (l.loadState ?? "loaded") === "loaded" && !own.some((n) => n.kind === "sailed")) continue;
      rows.push({ ...row, moved, told: null });
      continue;
    }
    const told = own.find((n) => n.kind === "dates_changed");
    if (told) rows.push({ ...row, toldWhat: told.subject ?? "", told: { at: told.toldAt.toISOString(), byName: told.toldByName, channel: told.channel } });
  }
  return rows.sort((a, b) => a.jobNumber.localeCompare(b.jobNumber));
}

/**
 * The shipments booked on a sailing still to leave (Council Outlay 19, S4), with who confirmed it to the customer since it
 * was linked: not a cancelled or Short-shipped one. `due`: to be confirmed yet. One moved here is never due - its customer
 * is told on "Rolled" - nor one linked before confirmations were kept; both can be confirmed all the same. By job number.
 */
export function bookedRows(links: readonly NoticeLink[], notices: readonly ToldNotice[], dates: SailingDates, cancelledStatus: string): NoticeRow[] {
  if (dates.hasSailed) return [];
  const lastChange = [...dates.changes].sort((a, b) => b.changedAt.getTime() - a.changedAt.getTime())[0];
  return links
    .filter((l) => l.removedAt === null && l.status !== cancelledStatus && l.loadState !== "short_shipped")
    .map((l) => {
      const told = toldSince(notices, l.shipmentId, l.linkedAt, "first");
      return { shipmentId: l.shipmentId, jobNumber: l.jobNumber, customer: l.customer, ...(lastChange ? { movedAt: lastChange.changedAt.toISOString() } : {}), due: told === null && !!l.toConfirm && !dates.cutoffPassed, told };
    })
    .sort((a, b) => a.jobNumber.localeCompare(b.jobNumber));
}

/** A sailing's five lists, from every notice of its shipments (each with its kind). */
export interface CustomerLists {
  sailed: NoticeRow[];
  rolled: NoticeRow[];
  leftBehind: NoticeRow[];
  datesChanged: NoticeRow[];
  booked: NoticeRow[];
}

export function customerLists(links: readonly NoticeLink[], notices: readonly ToldNotice[], dates: SailingDates, cancelledStatus: string): CustomerLists {
  const of = (kind: SailingNoticeKind) => notices.filter((n) => n.kind === kind);
  return {
    sailed: sailedRows(links, of("sailed"), cancelledStatus),
    rolled: rolledOrTakenOff(links, notices, cancelledStatus),
    leftBehind: leftBehindRows(links, of("left_behind"), cancelledStatus),
    datesChanged: datesChangedRows(links, notices, dates, cancelledStatus),
    booked: bookedRows(links, of("booking_confirmed"), dates, cancelledStatus),
  };
}

/** The list a kind is recorded from. */
export const rowsOfKind = (lists: CustomerLists, kind: SailingNoticeKind): NoticeRow[] =>
  kind === "sailed" ? lists.sailed : kind === "rolled" ? lists.rolled : kind === "left_behind" ? lists.leftBehind : kind === "booking_confirmed" ? lists.booked : lists.datesChanged;

/**
 * How many customers of a sailing are still to tell (the board's mark, Owl Council 2, S2): those of the shipments rolled
 * on from it or taken off it, left behind by it or told dates that have moved, and - once it has left - those of the shipments that sailed.
 */
export function notToldCount(lists: CustomerLists, hasSailed: boolean): number {
  const open = (rows: readonly NoticeRow[]) => rows.filter((r) => r.told === null).length;
  return (hasSailed ? open(lists.sailed) : 0) + open(lists.rolled) + open(lists.leftBehind) + open(lists.datesChanged);
}

/** How many bookings are still to confirm to the customer: a mark of its own, not counted among those not told. */
export const toConfirmCount = (lists: Pick<CustomerLists, "booked">): number => lists.booked.filter((r) => r.due).length;

/** Why a shipment is no longer on the list of a kind. */
const GONE: Record<SailingNoticeKind, string> = {
  sailed: "taken off the sailing, cancelled or not marked Loaded now",
  rolled: "back on this sailing or cancelled",
  left_behind: "taken off the sailing, cancelled or no longer marked Short-shipped",
  dates_changed: "taken off the sailing, cancelled, or its dates are as the customer knows them",
  booking_confirmed: "taken off the sailing, cancelled or marked Short-shipped",
};

/** Why these shipments cannot be recorded as told, or null: each must be on the list of that kind. `links`, the sailing's own, name the ones that are not. */
export function recordRefusal(shipmentIds: readonly string[], rows: readonly NoticeRow[], kind: SailingNoticeKind, links: readonly Pick<NoticeLink, "shipmentId" | "jobNumber">[] = []): string | null {
  if (shipmentIds.length === 0) return "Tick the shipments whose customers were told.";
  if (shipmentIds.length > NOTICE_AT_ONCE_MAX) return `At most ${NOTICE_AT_ONCE_MAX} shipments at once.`;
  const known = new Set(rows.map((r) => r.shipmentId));
  const gone = shipmentIds.filter((id) => !known.has(id));
  if (gone.length === 0) return null;
  const names = [...new Set(gone.map((id) => links.find((l) => l.shipmentId === id)?.jobNumber || "A ticked shipment"))].join(", ");
  return `${names}: no longer on this list (${GONE[kind]}). Nothing was recorded: read the list again.`;
}

/** What the list showed of a ticked shipment when its customer was recorded as told: who had told them (`told.at`), and when it was moved. */
export interface SeenRow {
  shipmentId: string;
  toldAt?: string;
  movedAt?: string;
}

/**
 * Why a recording judged on what the list showed (`seen`) is refused, or null: a customer told that the cargo sailed by
 * somebody the list did not show yet, a shipment moved on again since, or a departure moved again. One told of a roll already is not refused here:
 * it gets no second notice (record).
 */
export function changedSinceSeen(shipmentIds: readonly string[], rows: readonly NoticeRow[], kind: SailingNoticeKind, seen: readonly SeenRow[]): string | null {
  const shown = new Map(seen.map((s) => [s.shipmentId, s]));
  const asked = rows.filter((r) => shipmentIds.includes(r.shipmentId) && shown.has(r.shipmentId));
  const name = (r: NoticeRow) => r.jobNumber || "A ticked shipment";
  if (kind === "rolled" || kind === "dates_changed" || kind === "booking_confirmed") {
    // A booking shown with no change of departure counts as none: its first change since is one too.
    const was = (r: NoticeRow) => shown.get(r.shipmentId)!.movedAt ?? (kind === "booking_confirmed" ? undefined : r.movedAt);
    const moved = asked.filter((r) => r.movedAt !== was(r));
    return moved.length === 0 ? null : `${moved.map(name).join(", ")}: ${kind === "rolled" ? "moved on again" : "the departure was moved again"} since the list was read. Nothing was recorded: read the list again.`;
  }
  // Told of being left behind already: no second notice is written (record), so nothing is refused.
  if (kind === "left_behind") return null;
  const told = asked.filter((r) => r.told && r.told.at !== shown.get(r.shipmentId)!.toldAt);
  if (told.length === 0) return null;
  return `The customer was told already. ${told.map((r) => `${name(r)}: ${r.told!.byName || "somebody"}, ${toldWhen(new Date(r.told!.at))}`).join("; ")}. Nothing was recorded: record it again if you told them once more.`;
}

const czDay = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}`;

/** What the notice says on the shipment's own record: "Sailed on WEEK 51", "Rolled from WEEK 51 to WEEK 52: Box full", "Left behind by WEEK 51: No room", "New dates of WEEK 51: departure 04.01.2027, was 30.12.2026". */
export function noticeSubject(kind: SailingNoticeKind, sailingName: string, row: Pick<NoticeRow, "movedTo" | "reason" | "moved" | "sailingCancelled" | "takenOff">): string {
  if (kind === "sailed") return `Sailed on ${sailingName}`;
  if (kind === "booking_confirmed") return `Booking confirmed on ${sailingName}`;
  if (kind === "left_behind") return `Left behind by ${sailingName}${row.reason ? `: ${row.reason}` : ""}`.slice(0, 500);
  if (kind === "dates_changed") return `New dates of ${sailingName}: ${(row.moved ?? []).map((m) => `${m.what === "ETA" ? "ETA" : "departure"} ${czDay(m.now)}, was ${czDay(m.told)}`).join("; ")}`.slice(0, 500);
  if (row.sailingCancelled || row.takenOff) return `${row.takenOff ? `Taken off ${sailingName}` : `${sailingName} cancelled`}${row.movedTo ? `, now on ${row.movedTo}` : ", waiting for another sailing"}${row.reason ? `: ${row.reason}` : ""}`.slice(0, 500);
  return `Rolled from ${sailingName}${row.movedTo ? ` to ${row.movedTo}` : ""}${row.reason ? `: ${row.reason}` : ""}`.slice(0, 500);
}
