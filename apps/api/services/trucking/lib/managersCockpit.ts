import { attentionSignal, cockpitCard, rankRow, urgentSignal, type CockpitSignal, type RankedRow } from "../../../lib/cockpit";
import { addDays } from "../../../lib/businessDate";
import { personEmail } from "../../../lib/cockpitPeopleRules";
import type { ConsignmentListItem, HaulierListItem } from "../interfaces/interfaces";
import type { TruckingCockpitCustomer, TruckingCockpitHauliers, TruckingCockpitList, TruckingCockpitRow, TruckingCockpitSignal, TruckingCockpitSignals } from "../interfaces/managers.interfaces";
import type { ConsignmentSignal, ConsignmentSignalKind } from "./consignmentSignals";

// Trucking → Managers, the Cockpit tab (Council Outlay 16, step 2): the consignments in work that need
// someone, in two cards. What is wrong and whether it is urgent is the one rule's to say
// (lib/consignmentSignals): nothing is judged here, only sorted into tiles and put in order - but for a
// job with nobody in Handled By, which Shipments knows and the Consignments list does not say (step 8). URGENT is
// to be done today, ATTENTION up to the next working day (D3). Pure; tested in tests/managersCockpit.test.ts.

/** The most rows a card carries; its count is always the whole. */
export const COCKPIT_ROW_LIMIT = 200;

/** Lower comes first in its card: a truck missing at the loading, then a delivery, then the papers and the money. */
interface Place {
  signal: TruckingCockpitSignal;
  rank: number;
}

/** Where each signal goes; null for one the cards leave out. A new kind has to say. */
export const COCKPIT_PLACE: Readonly<Record<ConsignmentSignalKind, Place | null>> = {
  not_picked_up: { signal: "notPickedUp", rank: 10 },
  no_show: { signal: "notPickedUp", rank: 11 },
  not_gated_in: { signal: "notPickedUp", rank: 12 },
  at_loading: { signal: "notPickedUp", rank: 13 },
  no_haulier: { signal: "noTruck", rank: 20 },
  order_not_sent: { signal: "noTruck", rank: 21 },
  haulier_not_confirmed: { signal: "haulier", rank: 22 },
  order_changed: { signal: "noTruck", rank: 23 },
  adr_stopped: { signal: "noTruck", rank: 19 },
  hub_no_onward: { signal: "noTruck", rank: 32 },
  screening_hit: { signal: "toApprove", rank: 24 },
  margin_below_floor: { signal: "toApprove", rank: 25 },
  // Answered: the desk changes the price or asks again.
  margin_refused: { signal: "toComplete", rank: 25 },
  truck_missing: { signal: "toComplete", rank: 26 },
  late: { signal: "late", rank: 30 },
  planned_late: { signal: "late", rank: 31 },
  slot_missed: { signal: "late", rank: 31 },
  delivery_unstamped: { signal: "late", rank: 33 },
  notice_due: { signal: "noticeDue", rank: 35 },
  failed_delivery: { signal: "exceptions", rank: 40 },
  exception_open: { signal: "exceptions", rank: 41 },
  job_claim: { signal: "exceptions", rank: 42 },
  customer_untold: { signal: "toTell", rank: 49 },
  promise_untold: { signal: "toTell", rank: 50 },
  goods_value_missing: { signal: "toComplete", rank: 60 },
  window_not_on_order: { signal: "toComplete", rank: 61 },
  fixed_day_missing: { signal: "toComplete", rank: 62 },
  no_promise: { signal: "toComplete", rank: 63 },
  waiting_uncharged: { signal: "toComplete", rank: 64 },
  pod_missing: { signal: "podMissing", rank: 70 },
  pod_to_check: { signal: "podToCheck", rank: 71 },
  notice: { signal: "toApprove", rank: 80 },
  margin_negative: { signal: "toApprove", rank: 81 },
  price_fallback: { signal: "toComplete", rank: 90 },
  // Nearly every new customer is one: they would fill the cards. Counted on a line of their own (D6).
  screening: null,
};

const NO_SIGNALS: TruckingCockpitSignals = { noTruck: 0, haulier: 0, notPickedUp: 0, late: 0, exceptions: 0, podMissing: 0, podToCheck: 0, noticeDue: 0, toApprove: 0, toTell: 0, toComplete: 0, nobody: 0 };
export const COCKPIT_SIGNALS = Object.keys(NO_SIGNALS) as TruckingCockpitSignal[];

/** The people of a road job as Shipments keeps them (cockpitPeopleRules personEmail reads the e-mail); "" for nobody. */
export interface JobPeople {
  handledBy: string;
  holidayCover: string;
}

export interface JudgedConsignment {
  item: ConsignmentListItem;
  signals: readonly ConsignmentSignal[];
  /** Its job's people; left out when they were not read, or Shipments no longer has the job */
  people?: JobPeople;
}

/** Booked and not yet ready to bill: somebody has to answer for it. */
export const isLive = (i: Pick<ConsignmentListItem, "status">): boolean => i.status !== "READY_TO_BILL" && i.status !== "CANCELLED";

/** The value of the person filter that asks for the jobs nobody handles. */
export const NOBODY = "nobody";
export const isHandledBy = (c: JudgedConsignment, person: string): boolean => !!c.people && (personEmail(c.people.handledBy) || NOBODY) === person;

/** Before every other urgent row. */
const LEGAL_RANK = 5;
/** Everything else can be nudged to somebody; this one belongs to no one (F5). After what stops a truck today. */
const NOBODY_RANK = 33;
const NOBODY_TEXT = "Nobody in Handled By on the job";

type Tagged = CockpitSignal & { kind: TruckingCockpitSignal };

/** The consignment's tags on the cockpit. A negative margin a manager approved is answered: the list keeps saying it, the cockpit does not ask again. */
function tagsOf({ item, signals, people }: JudgedConsignment): Tagged[] {
  const nobody = people && !personEmail(people.handledBy) && isLive(item) ? [urgentSignal(NOBODY_RANK, NOBODY_TEXT, "nobody") as Tagged] : [];
  const tags = signals.flatMap((s) => {
    const place = COCKPIT_PLACE[s.kind];
    if (!place || s.early || (s.kind === "margin_negative" && item.marginApproved)) return [];
    // A legal deadline that passes loses the claim for good: first in URGENT (Owl Council 4).
    const rank = s.kind === "job_claim" && s.urgent ? LEGAL_RANK : place.rank;
    const tag = (s.urgent ? urgentSignal : attentionSignal)(rank, s.text, place.signal) as Tagged;
    // A claim is worked on in the job's claims file: its tag opens it.
    return [s.kind === "job_claim" ? { ...tag, claimsOf: item.shipmentId } : tag];
  });
  return [...tags, ...nobody];
}

/** What the cockpit says of a consignment: the tiles that count it, and the card it is in; null when it is on neither. */
export function standingOf(c: JudgedConsignment): { signals: ReadonlySet<TruckingCockpitSignal>; urgent: boolean } | null {
  const tags = tagsOf(c);
  return tags.length ? { signals: new Set(tags.map((t) => t.kind)), urgent: tags.some((t) => t.urgent) } : null;
}

/**
 * The customers with something in work or on the cards, the most URGENT rows first (Owl Council 4, K18): whose week it is
 * going wrong in, and what the Cockpit can be narrowed to.
 */
export function cockpitCustomers(consignments: readonly JudgedConsignment[]): TruckingCockpitCustomer[] {
  const of = new Map<string, TruckingCockpitCustomer>();
  for (const c of consignments) {
    const standing = standingOf(c);
    const live = isLive(c.item);
    if (!standing && !live) continue;
    const at = of.get(c.item.customerId) ?? { id: c.item.customerId, name: c.item.customerName, inWork: 0, urgent: 0, attention: 0 };
    if (live) at.inWork += 1;
    if (standing) at[standing.urgent ? "urgent" : "attention"] += 1;
    of.set(at.id, at);
  }
  return [...of.values()].sort((a, b) => b.urgent - a.urgent || b.attention - a.attention || a.name.localeCompare(b.name, "cs"));
}

/** The rows of a card: the earliest pick-up first among equals. */
const byPickup = (a: TruckingCockpitRow, b: TruckingCockpitRow) => (a.pickupDate < b.pickupDate ? -1 : a.pickupDate > b.pickupDate ? 1 : a.ref.localeCompare(b.ref));

/**
 * The two cards and the signal tiles. The tiles count every row, whatever the cards are narrowed to; `only` narrows the
 * cards before they are cut, so a tile opens every row it counts. A row stays in the card its worst signal puts it in.
 */
export function cockpitCards(consignments: readonly JudgedConsignment[], only: TruckingCockpitSignal | null = null): { signals: TruckingCockpitSignals; urgent: TruckingCockpitList; attention: TruckingCockpitList } {
  const counts = { ...NO_SIGNALS };
  const rows: RankedRow<TruckingCockpitRow>[] = [];
  for (const c of consignments) {
    const tags = tagsOf(c);
    const kinds = new Set(tags.map((t) => t.kind));
    for (const kind of kinds) counts[kind] += 1;
    if (only && !kinds.has(only)) continue;
    const { item: i } = c;
    const row = rankRow<TruckingCockpitRow>(
      {
        id: i.id,
        ref: i.ref,
        shipmentId: i.shipmentId,
        jobNumber: i.jobNumber,
        scope: i.scope,
        status: i.status,
        customer: i.customerName,
        haulier: i.haulierName ?? "",
        pickupDate: i.pickupDate,
        promisedDate: i.promisedDate,
        handledBy: c.people?.handledBy ?? null,
        holidayCover: c.people?.holidayCover ?? null,
      },
      tags,
    );
    if (row) rows.push(row);
  }
  return {
    signals: counts,
    urgent: cockpitCard(rows.filter((r) => r.urgent), COCKPIT_ROW_LIMIT, byPickup),
    attention: cockpitCard(rows.filter((r) => !r.urgent), COCKPIT_ROW_LIMIT, byPickup),
  };
}

/** Days ahead in which an ending insurance or licence is counted: the Hauliers tab's "Expiring in 30 days" chip. */
const EXPIRING_DAYS = 30;

type HaulierFacts = Pick<HaulierListItem, "customerId" | "issues" | "insuranceValidTo" | "licenceValidTo">;

/**
 * The hauliers line: the blocked and the ending ones by the rule of the Hauliers tab's chip they open (apps/web
 * trucking/_lib/hauliers HAULIER_CHIPS), with the blocked ones' ids, for the trips they still have open; what waits for
 * approval as the Approvals tab has it, the new companies among it (Owl Council 4, m4).
 */
export function haulierFigures(
  hauliers: readonly HaulierFacts[],
  waiting: readonly { missing: string | null }[],
  newCompanies: number,
  today: string,
): Omit<TruckingCockpitHauliers, "blockedOpenTrips"> & { blockedIds: string[] } {
  const until = addDays(today, EXPIRING_DAYS);
  const ends = (day: string | null) => !!day && day >= today && day <= until;
  const has = (h: HaulierFacts, code: string) => h.issues.some((i) => i.code === code);
  const blockedIds = hauliers.filter((h) => has(h, "blocked")).map((h) => h.customerId);
  return {
    waitingApproval: waiting.filter((w) => !w.missing).length + newCompanies,
    notReady: waiting.filter((w) => w.missing).length,
    blocked: blockedIds.length,
    expiring: hauliers.filter((h) => ends(h.insuranceValidTo) || ends(h.licenceValidTo)).length,
    blockedIds,
  };
}
