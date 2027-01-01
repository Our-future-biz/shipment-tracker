// The parties a Co-Loading sailing carries and how each stands in sanctions screening (Owl Council 2,
// C9). One listed party holds the whole shared box: every other customer's cargo is stuck with it.
// So a sailing carrying a party nobody has screened - or one whose screening matched - is flagged.
// The parties are each counted shipment's Customer, Shipper, Consignee, Agent and customs party, and the
// service's handling agent (Council Outlay 19, C2). A company picked from the
// Customer Database is screened on its page there. A name typed by hand has no such page: the desk
// records its screening on the sailing's Screening card, kept with the shipment (Test Council S2-Q3),
// and until it does, the name counts as not screened. A hit follows the name: a match or a possible
// match recorded for it on any of the company's shipments, or a Customer Database company whose name
// reads the same and matched (Review money M2), counts on every shipment that types it. A clear made
// after a hit counts only on the shipments it was recorded with: a manager's decision that one
// shipment's party is "a different company of the same name" says nothing of the next one (Review 2,
// R2-M1; typedNameScreening). Pure.

import { businessDay } from "../../../lib/businessDate";
import { loadStateOf } from "./coLoadingLoadState";
import { isScreeningHit, isUnscreened, SCREENING_STATE_LABEL, SCREENING_STATE_ORDER, SCREENING_VALID_DAYS, screeningAgeDays, screeningChangedSince, screeningNameKey, screeningState, type ScreeningResult, type ScreeningState } from "../../../lib/screening";

export type PartyRole = "Customer" | "Shipper" | "Consignee" | "Agent" | "Customs party" | "Handling agent";

/**
 * A screening of a name typed by hand (Test Council S2-Q3), as a shipment's reading takes it: one of
 * the name's on any of the company's shipments, the shipment's own (`own`), or the match of a
 * Customer Database company whose name reads the same (`company`). typedNameScreening says which counts.
 */
export interface TypedScreening {
  /** The name it is found by (nameKeyOf). */
  nameKey: string;
  result: string;
  /** The lists it was checked against, as typed: "EU, UN, OFAC". */
  lists: string;
  note: string;
  /** The e-mail of who recorded it. */
  by: string;
  /** When it was recorded (ISO). */
  at: string;
  /** The job number of the shipment it was recorded with: another shipment than the one it counts on, as often as not. */
  recordedOn?: string;
  /** Not recorded for the name: the Customer Database company of the same name whose screening matched, and counts for it. `formerly`: the name is one it had before it was renamed. */
  company?: { id: string; name: string; formerly?: boolean };
  /** Recorded with this very shipment, its newest of the name: a clear after the name's hits counts only where it is its own (Review 2, R2-M1). */
  own?: boolean;
}

/** A shipment on the sailing with its three parties: the Customer Database id where one was picked, the name as the shipment shows it. */
export interface ShipmentParties {
  shipmentId: string;
  jobNumber: string;
  status: string;
  /** Its mark in the box: a Short-shipped one is not aboard. Left out where the shipment is read outside a sailing. */
  loadState?: string;
  customerId: string | null;
  customer: string;
  shipperId: string | null;
  shipper: string;
  consigneeId: string | null;
  consignee: string;
  /** Its Agent and the party customs clears it for (Council Outlay 19, C2): screened as the three above. Left out where they were not read. */
  agentId?: string | null;
  agent?: string;
  principalPartyId?: string | null;
  principalParty?: string;
  /**
   * The screenings of its parties typed by hand that its reading takes (Test Council S2-Q3, Review 2
   * R2-M1): each name's newest clear, possible match and match on any of the company's shipments, and
   * this shipment's own newest of the name, marked `own` (repository typedOf); left out when there are
   * none. typedNameScreening says which counts.
   */
  typed?: readonly TypedScreening[];
}

/** A company's last screening as the Customer Database gives it. */
export interface LastScreening {
  id: string;
  companyName: string;
  result: string;
  screenedAt: string | null;
}

/** A screening as a party typed by hand shows it: what it found, against which lists, the note, who and when. */
export interface RecordedScreening {
  /** lib/screening's ScreeningResult, spelt out for the API's schema as the Customer Database's CustomerScreening does. */
  result: "clear" | "possible_match" | "match";
  lists: string;
  note: string;
  by: string;
  at: string;
  /** The job number of the shipment it was recorded with (Review money M2): a match of a name counts wherever the name is typed. */
  recordedOn?: string;
  /**
   * The Customer Database company of the same name whose screening matched (Review money M2): its
   * screening is what counts, and lists, note and who are on its page there ("" here). Left out for a
   * screening recorded for the name. `formerly`: the name typed is one it had before it was renamed.
   */
  company?: { id: string; name: string; formerly?: boolean };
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
  /**
   * A name typed by hand (Test Council S2-Q3): the screening its state is read from, as
   * typedNameScreening says (Review 2, R2-M1) - a hit of the name recorded on any of the company's
   * shipments or a Customer Database company of the same name that matched (Review money M2), a
   * manager's clear of these shipments' party after it, or the name's newest screening - or null while
   * there is none. Left out for a Customer Database company: its screening is on its page there.
   */
  recorded?: RecordedScreening | null;
  /** A company renamed, or given another VAT number or country, after its clear screening (Test Council S2-14): why it is due again. Left out otherwise. */
  changedSince?: boolean;
  /** Clear, and screened more than AGEING_DAYS ago (Council Outlay 19, C8): a soft mark, which holds nothing. Left out otherwise. */
  ageing?: boolean;
}

/** A clear screening older than this gets a soft mark. */
export const AGEING_DAYS = 90;

export interface SailingScreening {
  /**
   * False when the Customer Database could not be read: nothing is known of its companies then and
   * nothing is said of them. A match recorded for a name typed by hand is known all the same: it is
   * listed and counted, never hidden (Test Council S2-15).
   */
  read: boolean;
  parties: ScreenedParty[];
  /** Parties never screened, or not within the days a clear screening counts for. */
  unscreened: number;
  /** Parties whose last screening found a match or a possible match. */
  hits: number;
  /** How many days a clear screening counts for (Council Outlay 19, C8); on a sailing's own read. */
  validDays?: number;
}

/** The screening of each of these shipments' parties (Test Council S2-Q2): beside a shipment before it is linked, and on its own page. */
export interface ShipmentsScreening {
  /** False when the Customer Database could not be read, as for a sailing. */
  read: boolean;
  shipments: { shipmentId: string; parties: ScreenedParty[]; unscreened: number; hits: number }[];
}

/** The longest name typed by hand a screening is recorded for, as long as a shipment's party names are. */
export const TYPED_NAME_MAX = 300;

/** How a name typed by hand is found again: trimmed, spaces as one, lower case (lib/screening screeningNameKey). A name changed on the shipment is another party, not screened yet. */
export const nameKeyOf = screeningNameKey;

const pressing = (state: ScreeningState) => SCREENING_STATE_ORDER.indexOf(state);
/** A result's weight: a match before a possible match before anything else. */
const resultWeight = (result: string) => (result === "match" ? 0 : result === "possible_match" ? 1 : 2);

type PartyNames = Pick<ShipmentParties, "customerId" | "customer" | "shipperId" | "shipper" | "consigneeId" | "consignee" | "agentId" | "agent" | "principalPartyId" | "principalParty">;

/** A shipment's parties, each with the Customer Database id where one was picked, the name as the shipment shows it, and its role (Council Outlay 19, C2). */
export const partiesOfShipment = (s: PartyNames): { id: string | null; name: string; role: PartyRole }[] => [
  { id: s.customerId, name: s.customer, role: "Customer" },
  { id: s.shipperId, name: s.shipper, role: "Shipper" },
  { id: s.consigneeId, name: s.consignee, role: "Consignee" },
  { id: s.agentId ?? null, name: s.agent ?? "", role: "Agent" },
  { id: s.principalPartyId ?? null, name: s.principalParty ?? "", role: "Customs party" },
];

/** The ids of the Customer Database companies these shipments name. */
export const partyIdsOf = (shipments: readonly PartyNames[]): string[] => [
  ...new Set(shipments.flatMap((s) => partiesOfShipment(s).flatMap((p) => (p.id ? [p.id.toLowerCase()] : [])))),
];

/** The names these shipments type by hand - a party with no Customer Database company picked - by name key, each once. */
export const typedNameKeysOf = (shipments: readonly PartyNames[]): string[] => [
  ...new Set(shipments.flatMap((s) => partiesOfShipment(s).filter((p) => !p.id && !!p.name?.trim()).map((p) => nameKeyOf(p.name)))),
];

const newestFirst = (a: TypedScreening, b: TypedScreening) => Date.parse(b.at) - Date.parse(a.at);

/** The most pressing of these screenings - a match before a possible match before anything else - of two alike the newest; null for none. */
export const mostPressingScreening = (screenings: readonly TypedScreening[]): TypedScreening | null =>
  [...screenings].sort((a, b) => resultWeight(a.result) - resultWeight(b.result) || newestFirst(a, b))[0] ?? null;

/**
 * What counts for a name typed by hand on one shipment (Review 2, R2-M1): a hit follows the name; a
 * clear made after a hit counts only on the shipments it was recorded with.
 * - `entries`: what the shipments database holds of the name for this shipment - the name's newest
 *   clear, possible match and match on any of the company's shipments, and this shipment's own newest
 *   screening of it (`own`). `companies`: the last screening of each Customer Database company whose
 *   name reads the same (nameKeyOf); a match or a possible match there is a hit of the name too
 *   (Review money M2), dated when it was screened.
 * - A hit anywhere counts here unless this shipment's own newest screening of the name is a clear made
 *   after every hit: a manager cleared this shipment's party as "a different company of the same name"
 *   (only a manager can, the judge seeing the hit), and that says nothing of the next shipment that
 *   types the name. A newer hit beats every older clear.
 * - Of the hits that count, the most pressing is shown, of two alike the newest: a weaker finding never
 *   hides a match.
 * - With no hit anywhere, the newest screening of the name decides, wherever it was recorded.
 * Null while there is none.
 */
export function typedNameScreening(nameKey: string, entries: readonly TypedScreening[], companies: readonly LastScreening[]): TypedScreening | null {
  const [own] = entries.filter((t) => t.own).sort(newestFirst);
  const ownClearAt = own?.result === "clear" ? Date.parse(own.at) : -Infinity;
  const hits = [
    ...entries.filter((t) => isScreeningHit(t.result)),
    ...companies
      .filter((c) => !!c.screenedAt && isScreeningHit(c.result))
      .map((c): TypedScreening => ({ nameKey, result: c.result, lists: "", note: "", by: "", at: c.screenedAt!, company: { id: c.id.toLowerCase(), name: c.companyName, ...(nameKeyOf(c.companyName) !== nameKey ? { formerly: true } : {}) } })),
  ];
  // A hit at the same moment as the clear still counts: the clear is not after it.
  const counting = hits.filter((h) => Date.parse(h.at) >= ownClearAt);
  if (counting.length > 0) return mostPressingScreening(counting);
  // There are hits, every one of them older than this shipment's own clear.
  if (hits.length > 0) return own ?? null;
  return [...entries].sort(newestFirst)[0] ?? null;
}

/** Where a name typed by hand on one shipment stands: from what counts for it there (TypedScreening), or none. */
const typedState = (recorded: TypedScreening | null, today: string, validDays: number): ScreeningState => (recorded ? screeningState({ result: recorded.result, screenedAt: recorded.at }, today, validDays) : "none");

/**
 * The sailing's parties with their screening, the most pressing first. `cancelledStatus` leaves a
 * cancelled shipment out, and a Short-shipped one is left out too (owner's decision, 29 Dec 2026):
 * their cargo is not in the box. `last` is each company's last screening by
 * id, null when it could not be read. `also`: the service's handling agent, a party of every box (Council
 * Outlay 19, C2); its id is asked of the Customer Database with the shipments' (lastScreeningsOf). `today` is YYYY-MM-DD. `matchedByName`: the Customer Database's
 * companies that matched, by the name key a typed name reads as (Review money M2); left out when it
 * could not be read, a typed name's own screenings still known. A name typed by hand stands on each
 * shipment as typedNameScreening says (Review 2, R2-M1), and on several shipments is one party, as
 * screened as the least screened of them. `validDays`: how long the company lets a clear screening count (lib/coLoadingSettings).
 */
export function sailingScreening(
  shipments: readonly ShipmentParties[],
  last: ReadonlyMap<string, LastScreening> | null,
  today: string,
  cancelledStatus: string,
  matchedByName?: ReadonlyMap<string, readonly LastScreening[]>,
  also?: { id: string; name: string } | null,
  validDays: number = SCREENING_VALID_DAYS,
): SailingScreening {
  const parties = new Map<string, ScreenedParty>();
  // A typed name's screening on each shipment it is on: its state is the most pressing of them.
  const typedOn = new Map<string, (TypedScreening | null)[]>();
  const add = (s: Pick<ShipmentParties, "jobNumber" | "typed">, id: string | null, name: string, role: PartyRole) => {
    const typed = name.trim();
    if (!id && !typed) return;
    const key = id ? `id:${id.toLowerCase()}` : `name:${nameKeyOf(typed)}`;
    const known = id ? last?.get(id.toLowerCase()) : undefined;
    const party = parties.get(key) ?? {
      customerId: id ? id.toLowerCase() : null,
      name: known?.companyName || typed,
      roles: [],
      jobNumbers: [],
      // A company not found, or one whose screening was not read: no screening to read.
      state: known ? screeningState({ result: known.result, screenedAt: known.screenedAt }, today, validDays) : "none",
      screenedAt: known?.screenedAt ?? null,
      ...(known && screeningChangedSince(known) ? { changedSince: true } : {}),
    };
    if (!party.roles.includes(role)) party.roles.push(role);
    if (s.jobNumber && !party.jobNumbers.includes(s.jobNumber)) party.jobNumbers.push(s.jobNumber);
    parties.set(key, party);
    if (!id) {
      const nameKey = nameKeyOf(typed);
      const counts = typedNameScreening(nameKey, (s.typed ?? []).filter((t) => t.nameKey === nameKey), matchedByName?.get(nameKey) ?? []);
      typedOn.set(key, [...(typedOn.get(key) ?? []), counts]);
    }
  };
  for (const s of shipments) {
    if (s.status === cancelledStatus || loadStateOf(s.loadState) === "short_shipped") continue;
    for (const p of partiesOfShipment(s)) add(s, p.id, p.name, p.role);
  }
  // The service's handling agent is aboard every box of it, on no one shipment (Council Outlay 19, C2).
  if (also) add({ jobNumber: "" }, also.id, also.name, "Handling agent");
  for (const [key, seen] of typedOn) {
    const party = parties.get(key)!;
    // The most pressing of its shipments; of two alike, the older screening, which runs out first.
    const [worst] = [...seen].sort((a, b) => pressing(typedState(a, today, validDays)) - pressing(typedState(b, today, validDays)) || (a?.at ?? "").localeCompare(b?.at ?? ""));
    const recorded = worst ?? null;
    party.state = typedState(recorded, today, validDays);
    party.screenedAt = recorded?.at ?? null;
    party.recorded = recorded
      ? {
          result: recorded.result as ScreeningResult,
          lists: recorded.lists,
          note: recorded.note,
          by: recorded.by,
          at: recorded.at,
          // Where it was recorded, or the company it is (Review money M2): it may come from another sailing's shipment.
          ...(recorded.recordedOn ? { recordedOn: recorded.recordedOn } : {}),
          ...(recorded.company ? { company: recorded.company } : {}),
        }
      : null;
  }
  const list = [...parties.values()]
    .map((p) => ({ ...p, jobNumbers: [...p.jobNumbers].sort(), ...(p.state === "clear" && p.screenedAt && screeningAgeDays(p.screenedAt, today) > AGEING_DAYS ? { ageing: true } : {}) }))
    .sort((a, b) => pressing(a.state) - pressing(b.state) || a.name.localeCompare(b.name));
  if (!last) {
    // The Customer Database did not answer (Test Council S2-15): its companies are left unjudged, but a
    // match recorded here for a name typed by hand is still a match.
    const known = list.filter((p) => p.customerId === null && isScreeningHit(p.state));
    return { read: false, parties: known, unscreened: 0, hits: known.length };
  }
  return { read: true, parties: list, unscreened: list.filter((p) => isUnscreened(p.state)).length, hits: list.filter((p) => isScreeningHit(p.state)).length };
}

/** Each shipment's parties with their screening, judged as on a sailing (Test Council S2-Q2), a typed name as typedNameScreening says (Review 2, R2-M1). */
export function shipmentsScreening(
  shipments: readonly ShipmentParties[],
  last: ReadonlyMap<string, LastScreening> | null,
  today: string,
  cancelledStatus: string,
  matchedByName?: ReadonlyMap<string, readonly LastScreening[]>,
  validDays: number = SCREENING_VALID_DAYS,
): ShipmentsScreening {
  return {
    read: last !== null,
    shipments: shipments.map((s) => {
      const own = sailingScreening([s], last, today, cancelledStatus, matchedByName, null, validDays);
      return { shipmentId: s.shipmentId, parties: own.parties, unscreened: own.unscreened, hits: own.hits };
    }),
  };
}

const dayWords = (iso: string) => {
  const [y, m, d] = businessDay(new Date(iso)).split("-");
  return `${d}.${m}.${y}`;
};

/**
 * What the sailing's history keeps of the screening as the box leaves (Council Outlay 19, C7): each party in it, its
 * roles, how it stood and the day it was last screened - so it can be shown later, whatever is screened since.
 */
export function screeningProof(screening: Pick<SailingScreening, "read" | "parties">): string {
  const parties = screening.parties.map((p) => `${p.name} (${p.roles.join(", ")}): ${SCREENING_STATE_LABEL[p.state]}${p.screenedAt ? ` ${dayWords(p.screenedAt)}` : ""}`).join("; ");
  if (!screening.read) return `the Customer Database could not be read${parties ? `; known all the same: ${parties}` : ""}`;
  return parties || "no party in the box";
}

/** The shipments of these that carry `name` typed by hand as one of their parties, by id; a cancelled one is left out (Test Council S2-Q3). */
export function shipmentsTyping(shipments: readonly ShipmentParties[], name: string, cancelledStatus: string): string[] {
  const key = nameKeyOf(name);
  return shipments
    .filter((s) => s.status !== cancelledStatus && partiesOfShipment(s).some((p) => !p.id && !!p.name && nameKeyOf(p.name) === key))
    .map((s) => s.shipmentId);
}

/** Why a screening cannot be recorded for this name typed by hand, or null. */
export function typedNameRefusal(name: string): string | null {
  const typed = name.trim();
  if (!typed) return "Say which party typed by hand was screened.";
  if (typed.length > TYPED_NAME_MAX) return `Keep the party's name to ${TYPED_NAME_MAX} characters.`;
  return null;
}
