import { businessInstant } from "../../../lib/businessDate";
import { pickupWhen, weekdayDate, type RoadDay } from "../../../lib/roadWork";
import { notConfirmedPresses } from "./notConfirmed";

const laterOf = (a: Date, b: Date) => (a.getTime() >= b.getTime() ? a : b);
import type { TruckingBellNotice } from "../interfaces/interfaces";
import type { TruckingEventPayload } from "../schemas/truckingEvent.schema";

// The Trucking bell's lines (Owl Council 3, M7): worked out from the trips each time, the same
// working-day rule as the worklist and Shipments → Managers (lib/roadWork). Pure.

export interface BellTrip {
  id: string;
  ref: string;
  haulierName: string;
  plannedPickupDate: string;
  status: string;
  orderSentAt: Date | null;
  orderSentByUserId: string | null;
  rejectedAt: Date | null;
  rejectReason: string | null;
  confirmedAt: Date | null;
  cancelledAt: Date | null;
  /** An FTL trip whose booking is Express: chased from 12:00 the working day before, as the consignment's signal says */
  express?: boolean;
}

/**
 * What the user has read: "tripId:kind" → when. A line is read only when it was read after the event
 * it now tells of (Test Council S8-05: read once, it never rang again - not when the pick-up day came
 * and the line turned urgent, not when the haulier rejected the order a second time). A plain set
 * (an older caller) reads as "read, whenever".
 */
export type BellSeen = ReadonlySet<string> | ReadonlyMap<string, Date>;

const readSince = (seen: BellSeen, id: string, since: Date | null): boolean => {
  if (!(seen instanceof Map)) return seen.has(id);
  const at = (seen as ReadonlyMap<string, Date>).get(id);
  return !!at && (!since || at.getTime() >= since.getTime());
};

/** How long a rejection stays a bell line. */
export const BELL_REJECTED_DAYS = 7;

/**
 * The lines for one user: the trips they sent, or every trip for a manager (the road managers of
 * the desk - D8: a manager of any department). `seen` holds "tripId:kind" read before.
 */
export function bellLines(
  trips: readonly BellTrip[],
  day: RoadDay,
  viewer: { userId: string; manager: boolean },
  seen: BellSeen,
  consignmentOf: ReadonlyMap<string, string> = new Map(),
): TruckingBellNotice[] {
  const out: TruckingBellNotice[] = [];
  for (const t of trips) {
    if (t.cancelledAt || t.confirmedAt || !t.orderSentAt) continue;
    if (!viewer.manager && t.orderSentByUserId !== viewer.userId) continue;
    const base = { tripId: t.id, tripRef: t.ref, consignmentId: consignmentOf.get(t.id) ?? null, haulierName: t.haulierName, pickupDate: t.plannedPickupDate };
    if (t.rejectedAt) {
      const id = `${t.id}:REJECTED`;
      out.push({
        ...base,
        id,
        kind: "REJECTED",
        text: `${t.haulierName} rejected ${t.ref}${t.rejectReason ? `: “${t.rejectReason}”` : ""} — swap the haulier (pick-up ${weekdayDate(t.plannedPickupDate)})`,
        at: t.rejectedAt.toISOString(),
        urgent: true,
        // A second rejection after a re-send is a new event.
        read: readSince(seen, id, t.rejectedAt),
      });
      continue;
    }
    if (t.status !== "ORDERED") continue;
    const when = pickupWhen(t.plannedPickupDate, day);
    if (!notConfirmedPresses(t.plannedPickupDate, !!t.express, day)) continue;
    const id = `${t.id}:NOT_CONFIRMED`;
    const pickup = when === "passed" ? `pick-up ${weekdayDate(t.plannedPickupDate)} passed` : when === "today" ? "pick-up today" : `pick-up ${weekdayDate(t.plannedPickupDate)}`;
    out.push({
      ...base,
      id,
      kind: "NOT_CONFIRMED",
      text: `${t.ref} not confirmed by ${t.haulierName} — ${pickup}`,
      at: t.orderSentAt.toISOString(),
      urgent: true,
      // Read before the order last went out, or before the pick-up day began, it rings again.
      read: readSince(seen, id, when !== "next" ? laterOf(t.orderSentAt, businessInstant(t.plannedPickupDate, "00:00")) : t.orderSentAt),
    });
  }
  return out.sort((a, b) => Number(b.urgent) - Number(a.urgent) || a.pickupDate.localeCompare(b.pickupDate) || a.tripRef.localeCompare(b.tripRef));
}

// ---- a customer's contract list about to end (Owl Council 3, S8) ------------------------------------

/** How long before a customer's sell list ends the bell warns. */
export const LIST_WARN_DAYS = 30;

const dayDiff = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const czDay = (d: string) => `${Number(d.slice(8, 10))}. ${Number(d.slice(5, 7))}. ${d.slice(0, 4)}`;

const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** A customer's sell list, or a haulier's buy list, about to end: the version that ends, and the next one when it leaves days uncovered. */
export interface ListEnding {
  tariffId: string;
  /** The version that ends: each ending is a bell line of its own (Test Council S12-06) */
  versionId: string;
  name: string;
  /** Whose it is: the customer, or the haulier of a buy list */
  customerId: string;
  endsOn: string;
  daysLeft: number;
  /** The first day of the next binding version when it does not follow the day after: the days between are priced at Standard */
  nextFrom: string | null;
}

/**
 * The customers' sell lists whose version binding today ends within 30 days with no binding version after it, or
 * with one that starts later than the day after (Test Council S12-08: ends 31.12, next from 15.1 - the two weeks
 * between were priced at Standard with no warning): the customer would be priced at Standard from the day after.
 * With `side` BUY the hauliers' buy lists by the same rule: the haulier would have no price (Council Outlay 16, F4),
 * and one that ended within the last 30 days stays, its `daysLeft` below 0.
 * `versions` are the binding (activated, not superseded) versions of the tariffs.
 */
export function listsEnding(
  tariffs: readonly { id: string; name: string; side: string; ownerCustomerId: string | null }[],
  versions: readonly { id: string; tariffId: string; validFrom: string; validTo: string | null }[],
  today: string,
  side: "SELL" | "BUY" = "SELL",
): ListEnding[] {
  const out: ListEnding[] = [];
  for (const t of tariffs) {
    if (t.side !== side || !t.ownerCustomerId) continue;
    const own = versions.filter((v) => v.tariffId === t.id);
    const now =
      own.find((v) => v.validFrom <= today && (!v.validTo || v.validTo >= today)) ??
      // A haulier's list that ended lately has no price today; a customer's is priced at Standard, and was told.
      (side === "BUY" ? own.filter((v) => v.validTo && v.validTo < today).sort((a, b) => b.validTo!.localeCompare(a.validTo!))[0] : undefined);
    if (!now?.validTo) continue;
    const daysLeft = dayDiff(today, now.validTo);
    if (Math.abs(daysLeft) > LIST_WARN_DAYS) continue;
    const next = own.filter((v) => v.validFrom > now.validTo!).sort((a, b) => a.validFrom.localeCompare(b.validFrom))[0];
    if (next && next.validFrom === nextDay(now.validTo)) continue;
    out.push({ tariffId: t.id, versionId: now.id, name: t.name, customerId: t.ownerCustomerId, endsOn: now.validTo, daysLeft, nextFrom: next?.validFrom ?? null });
  }
  return out;
}

/**
 * The bell lines of the lists ending: for the customer's sales owner and the managers. A customer the Customer
 * Database could not give (`customerName` "") is still a line for the managers, without the name (S12-08).
 */
export function sellListLines(
  ending: readonly (ListEnding & { customerName: string; salesOwnerUserId: string | null })[],
  viewer: { userId: string; manager: boolean },
  seen: BellSeen,
): TruckingBellNotice[] {
  return ending
    .filter((e) => viewer.manager || (!!e.salesOwnerUserId && e.salesOwnerUserId === viewer.userId))
    .map((e) => {
      // Keyed by the version that ends, not by the list (Test Council S12-06): "read" is kept per key for good,
      // so a list renewed each year or quarter warned once in its life - the next ending came back already read.
      const id = `${e.versionId}:SELL_LIST_ENDING`;
      const when = e.daysLeft <= 0 ? " (today)" : ` (in ${e.daysLeft} day${e.daysLeft === 1 ? "" : "s"})`;
      const whose = e.customerName ? `${e.customerName}'s contract list` : "The contract list";
      const after = e.nextFrom
        ? `and its next version starts only on ${czDay(e.nextFrom)}: bring that start forward, or the customer is priced at Standard in between`
        : "with no next version: agree its new prices, or the customer is priced at Standard";
      return {
        id,
        kind: "SELL_LIST_ENDING" as const,
        tripId: e.tariffId,
        tripRef: e.name,
        consignmentId: null,
        haulierName: e.customerName,
        pickupDate: e.endsOn,
        href: `/trucking/tariffs/${e.tariffId}`,
        text: `${whose} ${e.name} ends on ${czDay(e.endsOn)}${when} ${after}`,
        // The day it ends, not the moment the bell was read, which changed on every refresh (Test Council S12-07).
        at: `${e.endsOn}T00:00:00.000Z`,
        urgent: e.daysLeft <= 7,
        read: seen.has(id),
      };
    });
}

/**
 * Bell lines to mark as seen, each once, their ids in lower case as the database keeps them: the same line twice
 * in one request - or one id typed in two letter cases - made the upsert fail as a whole (Review 4, C minor 4).
 */
export function bellLinesOnce<K extends string>(lines: readonly { tripId: string; kind: K }[]): { tripId: string; kind: K }[] {
  return [...new Map(lines.map((x) => [`${x.tripId.toLowerCase()}:${x.kind}`, { tripId: x.tripId.toLowerCase(), kind: x.kind }])).values()];
}

/** A manager's answers as bell lines of those they are for, newest first (Council Outlay 16, D15): one event, one line. */
export function answerLines(events: readonly { id: string; at: Date; byName: string; payload: Pick<TruckingEventPayload, "answer" | "reason"> }[], seen: BellSeen): TruckingBellNotice[] {
  return events.flatMap((e) => {
    const { answer, reason } = e.payload;
    if (!answer) return [];
    const id = `${e.id}:ANSWERED`;
    return [
      { id, kind: "ANSWERED" as const, tripId: e.id, tripRef: answer.title, consignmentId: null, haulierName: e.byName, pickupDate: "", href: answer.href, text: reason ?? "", at: e.at.toISOString(), urgent: false, read: seen.has(id) },
    ];
  });
}
