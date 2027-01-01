// Who fills the box, and who is missing (Owl Council 2, S12): a service's customers by W/M over its
// last eight sailings that left, and those not seen for four weeks - a call list. No money. Pure.

import { businessDay } from "../../../lib/businessDate";
import { screeningNameKey } from "../../../lib/screening";
import { aboard } from "./coLoadingLoadState";
import { boxNeverSailed, leftDay, sailingHasLeft } from "./coLoadingMonths";

export const FILLER_SAILINGS = 8;
export const NOT_SEEN_DAYS = 28;

export interface FillerSailing {
  /** YYYY-MM-DD, or null for one without it; the sailings counted are those that left. */
  departureDate: string | null;
  /** What one with no departure date is ordered by (lib/coLoadingMonths leftDay). */
  cutoffDate?: string | null;
  createdAt?: Date;
  /** Its stage: one never set to Departed with no counted shipment most likely never sailed (boxNeverSailed), and takes no place among the eight. Left out, it is counted. */
  stage?: string;
  /** `customerId`: the company picked from the Customer Database; null or left out for a name typed by hand. `loadState`: a Short-shipped one carried nothing. */
  rows: readonly { customer: string; customerId?: string | null; counted: boolean; loadState?: string; freightTons: number }[];
}

/** A company of the Customer Database a name typed by hand may read as, with the names it had before it was renamed. */
export interface NamedCompany {
  id: string;
  companyName: string;
  formerNames: readonly string[];
}

export interface ServiceFiller {
  /** The company in the Customer Database; null for a name typed by hand. */
  customerId: string | null;
  customer: string;
  /** W/M carried over the sailings counted. */
  wm: number;
  /** Its share of all the W/M carried, in %, one decimal. */
  sharePct: number;
  shipments: number;
  /** On how many of the sailings counted. */
  sailings: number;
  /** Its last sailing's departure, YYYY-MM-DD; "" when that sailing has no departure date. */
  lastDeparture: string;
  /** Its last sailing left more than four weeks ago and it has no counted shipment on one still to come, nor one left behind since: one to call. */
  notSeen: boolean;
  /** Who of us looks after the company, by name; "" for nobody, and for a name typed by hand. */
  owner?: string;
  /** Who called it since its last sailing and when (ISO), while it is not seen; left out when nobody has. */
  called?: { at: string; byName: string; note: string };
}

/** What recording a call answers: the list as it is now, and whether the call reached the customer's Communication log. */
export interface FillerCalled extends ServiceFillers {
  logged: boolean;
}

/** The most characters of what was said in a call. */
export const CALL_NOTE_MAX = 500;

export interface ServiceFillers {
  /** How many sailings were counted (at most eight), and the first and last departure date among them; "" with none. */
  sailings: number;
  from: string;
  to: string;
  totalWm: number;
  /** Most W/M first. */
  customers: ServiceFiller[];
}

/**
 * The customers with who looks after each and - for one not seen - the last call made to it since its last sailing
 * (Council Outlay 19, S9): a call before that one was about an earlier gap. One seen again carries none.
 */
export function withOwnerAndCall(fillers: ServiceFillers, ownerOf: (customerId: string) => string, calls: ReadonlyMap<string, { calledAt: Date; calledByName: string; note: string }>): ServiceFillers {
  return {
    ...fillers,
    customers: fillers.customers.map((c) => {
      const call = c.customerId && c.notSeen ? calls.get(c.customerId) : undefined;
      const current = call && businessDay(call.calledAt) > c.lastDeparture ? call : undefined;
      return { ...c, owner: c.customerId ? ownerOf(c.customerId) : "", ...(current ? { called: { at: current.calledAt.toISOString(), byName: current.calledByName, note: current.note } } : {}) };
    }),
  };
}

const czDay = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
/** The call in the customer's Communication log. */
export const callLogText = (serviceName: string, lastDeparture: string, note: string): string =>
  [`Called about ${serviceName}: nothing on our sailings ${lastDeparture ? `since ${czDay(lastDeparture)}` : "for four weeks"}`, note].filter(Boolean).join(" · ");

const round = (n: number, d: number) => Math.round(n * 10 ** d) / 10 ** d;
const minus = (ymd: string, days: number) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
};

/**
 * The last eight sailings that left - by their stage, or a departure date before `today`, as the trend and the months
 * count them (lib/coLoadingMonths sailingHasLeft) - and who filled them. A box that most likely never
 * sailed is left out before the eight are picked, as the trend leaves it out (Test Council S2-07): eight show when
 * eight sailed. A company is one customer whatever its shipments call it - an invoiced one keeps the name it was billed
 * with after a rename - shown by its name now (`names`, by id), or the newest its shipments hold when that is not known;
 * a name typed by hand joins the one company of that name - of the shipments', then of the Customer Database (`companies`) -
 * and else the one company that had that name before it was renamed: a name two companies had is neither's.
 * Only what sailed counts for a customer: a Short-shipped shipment gives no W/M, shipment or sailing (owner's decision, 31 Dec 2026).
 * The sailings still to come only say who is booked: a customer with a counted shipment on one is not missing, nor is one
 * whose cargo was left behind of a sailing of the last four weeks: it waits for the next one. Nor is one with a shipment on
 * the service's waiting list (`waiting`), as after a cancelled sailing.
 */
export function serviceFillers(sailings: readonly FillerSailing[], today: string, names: ReadonlyMap<string, string> = new Map(), companies: readonly NamedCompany[] = [], waiting: readonly { customer: string; customerId: string | null }[] = []): ServiceFillers {
  const left = sailings
    .filter((s) => sailingHasLeft({ stage: s.stage ?? "", departureDate: s.departureDate }, today))
    .filter((s) => s.stage === undefined || !boxNeverSailed(s.stage, s.rows.filter((r) => r.counted).length))
    .sort((a, b) => leftDay(b).localeCompare(leftDay(a)))
    .slice(0, FILLER_SAILINGS);
  const by = new Map<string, { customerId: string | null; customer: string; wm: number; shipments: number; sailings: Set<number>; last: FillerSailing }>();
  const tidy = (name: string) => name.replace(/\s+/g, " ").trim();
  // The companies by id, named; the newest sailing comes first, so its shipments' name is the newest.
  const named = new Map<string, string>();
  for (const r of left.flatMap((s) => s.rows)) {
    if (r.counted && r.customerId && !named.has(r.customerId)) named.set(r.customerId, tidy(names.get(r.customerId) ?? "") || tidy(r.customer) || "(no customer)");
  }
  // Which companies a name typed by hand reads as (lib/screening screeningNameKey): of the shipments', by the name now, by a former one.
  const [ofShipments, byName, byFormer] = [new Map<string, Set<string>>(), new Map<string, Set<string>>(), new Map<string, Set<string>>()];
  const add = (to: Map<string, Set<string>>, name: string, id: string) => to.set(screeningNameKey(name), (to.get(screeningNameKey(name)) ?? new Set<string>()).add(id));
  for (const [id, name] of named) add(ofShipments, name, id);
  for (const c of companies) {
    add(byName, c.companyName, c.id);
    for (const former of c.formerNames) add(byFormer, former, c.id);
  }
  const companyTyped = (name: string): string | null => {
    const key = screeningNameKey(name);
    const ids = [...(ofShipments.get(key) ?? byName.get(key) ?? byFormer.get(key) ?? [])];
    return ids.length === 1 ? ids[0]! : null;
  };
  const nameOf = (id: string) => named.get(id) ?? tidy(companies.find((c) => c.id === id)?.companyName ?? "");
  const typedKey = (name: string) => `typed:${screeningNameKey(name)}`;
  let total = 0;
  for (const s of left) {
    for (const r of s.rows) {
      if (!aboard(r)) continue;
      const typed = tidy(r.customer) || "(no customer)";
      const id = r.customerId || companyTyped(typed);
      const key = id ?? typedKey(typed);
      // The newest sailing comes first, so the first one a customer is met on is its last.
      const e = by.get(key) ?? { customerId: id, customer: id ? nameOf(id) : typed, wm: 0, shipments: 0, sailings: new Set<number>(), last: s };
      e.wm += r.freightTons || 0;
      e.shipments += 1;
      e.sailings.add(left.indexOf(s));
      by.set(key, e);
      total += r.freightTons || 0;
    }
  }
  // Who is on a sailing still to come, by company and by the name its shipment shows: one typed by hand on the sailings that left is found by it too.
  const cutoff = minus(today, NOT_SEEN_DAYS);
  const booked = new Set(
    sailings
      .flatMap((s) =>
        !sailingHasLeft({ stage: s.stage ?? "", departureDate: s.departureDate }, today)
          ? s.rows.filter((r) => r.counted)
          : // Left behind of a sailing of the last four weeks: the cargo is still with us.
            leftDay(s) >= cutoff
            ? s.rows.filter((r) => r.counted && !aboard(r))
            : [],
      )
      .concat(waiting.map((w) => ({ ...w, counted: true, freightTons: 0 })))
      .flatMap((r) => [r.customerId || companyTyped(r.customer) || "", typedKey(r.customer)]),
  );
  const customers = [...by]
    .map(([key, e]) => ({
      customerId: e.customerId,
      customer: e.customer,
      wm: round(e.wm, 2),
      sharePct: total > 0 ? round((e.wm / total) * 100, 1) : 0,
      shipments: e.shipments,
      sailings: e.sailings.size,
      lastDeparture: e.last.departureDate ?? "",
      notSeen: leftDay(e.last) < cutoff && !booked.has(key),
    }))
    .sort((a, b) => b.wm - a.wm || a.customer.localeCompare(b.customer));
  const dates = left.flatMap((s) => (s.departureDate ? [s.departureDate] : []));
  return {
    sailings: left.length,
    from: dates.at(-1) ?? "",
    to: dates[0] ?? "",
    totalWm: round(total, 2),
    customers,
  };
}
