// The parties a Co-Loading sailing carries and how each stands in sanctions screening (Owl Council 2,
// C9). One listed party holds the whole shared box: every other customer's cargo is stuck with it.
// So a sailing carrying a party nobody has screened - or one whose screening matched - is flagged.
// The parties are each counted shipment's Customer, Shipper and Consignee; a name typed by hand,
// not picked from the Customer Database, has no screening to read and counts as not screened. Pure.

import { isScreeningHit, isUnscreened, SCREENING_STATE_ORDER, screeningState, type ScreeningState } from "../../../lib/screening";

export type PartyRole = "Customer" | "Shipper" | "Consignee";

/** A shipment on the sailing with its three parties: the Customer Database id where one was picked, the name as the shipment shows it. */
export interface ShipmentParties {
  shipmentId: string;
  jobNumber: string;
  status: string;
  customerId: string | null;
  customer: string;
  shipperId: string | null;
  shipper: string;
  consigneeId: string | null;
  consignee: string;
}

/** A company's last screening as the Customer Database gives it. */
export interface LastScreening {
  id: string;
  companyName: string;
  result: string;
  screenedAt: string | null;
}

export interface ScreenedParty {
  /** Its Customer Database id; null for a name typed by hand. */
  customerId: string | null;
  name: string;
  roles: PartyRole[];
  /** The shipments it is on, by job number. */
  jobNumbers: string[];
  state: ScreeningState;
  /** When it was last screened (ISO); null when never. */
  screenedAt: string | null;
}

export interface SailingScreening {
  /** False when the Customer Database could not be read: nothing is known then, and nothing is flagged. */
  read: boolean;
  parties: ScreenedParty[];
  /** Parties never screened, or not within the year. */
  unscreened: number;
  /** Parties whose last screening found a match or a possible match. */
  hits: number;
}

/** The ids of the Customer Database companies these shipments name. */
export const partyIdsOf = (shipments: readonly ShipmentParties[]): string[] => [
  ...new Set(shipments.flatMap((s) => [s.customerId, s.shipperId, s.consigneeId].filter((id): id is string => !!id).map((id) => id.toLowerCase()))),
];

/**
 * The sailing's parties with their screening, the most pressing first. `cancelledStatus` leaves a
 * cancelled shipment out: its cargo is not in the box. `last` is each company's last screening by
 * id, null when it could not be read. `today` is YYYY-MM-DD.
 */
export function sailingScreening(shipments: readonly ShipmentParties[], last: ReadonlyMap<string, LastScreening> | null, today: string, cancelledStatus: string): SailingScreening {
  if (!last) return { read: false, parties: [], unscreened: 0, hits: 0 };
  const parties = new Map<string, ScreenedParty>();
  const add = (id: string | null, name: string, role: PartyRole, jobNumber: string) => {
    const typed = name.trim();
    if (!id && !typed) return;
    const key = id ? `id:${id.toLowerCase()}` : `name:${typed.toLowerCase()}`;
    const known = id ? last.get(id.toLowerCase()) : undefined;
    const party = parties.get(key) ?? {
      customerId: id ? id.toLowerCase() : null,
      name: known?.companyName || typed,
      roles: [],
      jobNumbers: [],
      // A company not found (deleted since) or a typed name: no screening to read.
      state: known ? screeningState({ result: known.result, screenedAt: known.screenedAt }, today) : "none",
      screenedAt: known?.screenedAt ?? null,
    };
    if (!party.roles.includes(role)) party.roles.push(role);
    if (!party.jobNumbers.includes(jobNumber)) party.jobNumbers.push(jobNumber);
    parties.set(key, party);
  };
  for (const s of shipments) {
    if (s.status === cancelledStatus) continue;
    add(s.customerId, s.customer, "Customer", s.jobNumber);
    add(s.shipperId, s.shipper, "Shipper", s.jobNumber);
    add(s.consigneeId, s.consignee, "Consignee", s.jobNumber);
  }
  const list = [...parties.values()]
    .map((p) => ({ ...p, jobNumbers: [...p.jobNumbers].sort() }))
    .sort((a, b) => SCREENING_STATE_ORDER.indexOf(a.state) - SCREENING_STATE_ORDER.indexOf(b.state) || a.name.localeCompare(b.name));
  return { read: true, parties: list, unscreened: list.filter((p) => isUnscreened(p.state)).length, hits: list.filter((p) => isScreeningHit(p.state)).length };
}
