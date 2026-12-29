// Who fills the box, and who is missing (Owl Council 2, S12): a service's customers by W/M over its
// last eight sailings that left, and those not seen for four weeks - a call list. No money. Pure.

import { boxNeverSailed, leftDay, sailingHasLeft } from "./coLoadingMonths";

export const FILLER_SAILINGS = 8;
export const NOT_SEEN_DAYS = 28;

export interface FillerSailing {
  /** YYYY-MM-DD, or null for one set to Departed without it; the sailings counted are those that left. */
  departureDate: string | null;
  /** What one with no departure date is ordered by (lib/coLoadingMonths leftDay). */
  cutoffDate?: string | null;
  createdAt?: Date;
  /** Its stage: one never set to Departed with no counted shipment most likely never sailed (boxNeverSailed), and takes no place among the eight. Left out, it is counted. */
  stage?: string;
  /** `customerId`: the company picked from the Customer Database; null or left out for a name typed by hand. */
  rows: readonly { customer: string; customerId?: string | null; counted: boolean; freightTons: number }[];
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
  /** Its last sailing left more than four weeks ago: one to call. */
  notSeen: boolean;
}

export interface ServiceFillers {
  /** How many sailings were counted (at most eight), and the first and last departure date among them; "" with none. */
  sailings: number;
  from: string;
  to: string;
  totalWm: number;
  /** Most W/M first. */
  customers: ServiceFiller[];
}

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
 * a name typed by hand joins the one company of that name.
 */
export function serviceFillers(sailings: readonly FillerSailing[], today: string, names: ReadonlyMap<string, string> = new Map()): ServiceFillers {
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
  const idsByName = new Map<string, string[]>();
  for (const [id, name] of named) idsByName.set(name.toLowerCase(), [...(idsByName.get(name.toLowerCase()) ?? []), id]);
  let total = 0;
  for (const s of left) {
    for (const r of s.rows) {
      if (!r.counted) continue;
      const typed = tidy(r.customer) || "(no customer)";
      const sameName = idsByName.get(typed.toLowerCase()) ?? [];
      const id = r.customerId || (sameName.length === 1 ? sameName[0]! : null);
      const key = id ?? `typed:${typed.toLowerCase()}`;
      // The newest sailing comes first, so the first one a customer is met on is its last.
      const e = by.get(key) ?? { customerId: id, customer: id ? named.get(id)! : typed, wm: 0, shipments: 0, sailings: new Set<number>(), last: s };
      e.wm += r.freightTons || 0;
      e.shipments += 1;
      e.sailings.add(left.indexOf(s));
      by.set(key, e);
      total += r.freightTons || 0;
    }
  }
  const cutoff = minus(today, NOT_SEEN_DAYS);
  const customers = [...by.values()]
    .map((e) => ({
      customerId: e.customerId,
      customer: e.customer,
      wm: round(e.wm, 2),
      sharePct: total > 0 ? round((e.wm / total) * 100, 1) : 0,
      shipments: e.shipments,
      sailings: e.sailings.size,
      lastDeparture: e.last.departureDate ?? "",
      notSeen: leftDay(e.last) < cutoff,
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
