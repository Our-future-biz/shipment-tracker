import { addDays, businessDay } from "../../../lib/businessDate";
import { attentionSignal, cockpitCard, rankRow, urgentSignal, type CockpitSignal, type RankedRow } from "../../../lib/cockpit";
import { previousWorkingDay } from "../../../lib/workingDays";
import type { FuelIndexMonth, HaulierIssueCode, HaulierListItem, TariffScope } from "../interfaces/interfaces";
import type { TruckingHaulierDependence, TruckingHaulierRow, TruckingHaulierRows, TruckingHaulierSignal, TruckingOpenWork } from "../interfaces/managers.interfaces";
import type { OpenWorkItem } from "../repositories/haulierOpenWork.repository";
import { formatDay } from "./format";
import { monthName } from "./managersMoney";
import { fuelIndexFor } from "./rateEngine";
import type { ListEnding } from "./truckingBell";
import { DEPENDENCE_PERCENT, ENDED_SHOWN_DAYS, ENDS_SOON_DAYS, ENDS_URGENT_DAYS, FUEL_WORKING_DAYS, GAP_DAYS, GAP_TIMES, SCORE } from "./managersLimits";

// Trucking → Managers, the Hauliers and prices tab (Council Outlay 16, step 6): which haulier, buy list, fuel index or
// lane needs a manager, and how urgently. Pure; its limits are lib/managersLimits. A haulier we neither use nor owe, with
// nothing open, is never on it, and "no bank account" is no signal; "not screened" is counted on the sanctions tile, with no
// row of its own (Owl Council 4, F11): they would fill the cards.

/** Lower comes first in its card. */
const RANK: Record<TruckingHaulierSignal, number> = { sanctions: 10, blocked: 11, vat: 12, papers: 13, fuel: 14, lists: 15, gaps: 16, scorecard: 17 };
export const HAULIER_SIGNALS = Object.keys(RANK) as TruckingHaulierSignal[];
/** The signals that are about what the haulier still runs: its row names it. */
const ABOUT_WORK: readonly TruckingHaulierSignal[] = ["sanctions", "blocked", "vat", "papers"];
const WORK_NAMED = 20;

type Tag = CockpitSignal & { kind: TruckingHaulierSignal };
/** Something a manager may have to look at. Without a tag it stays off the cards. */
export interface HaulierItem {
  row: Omit<TruckingHaulierRow, "tags">;
  tags: Tag[];
  /** The smallest comes first among equals */
  order: string;
}

const tag = (urgent: boolean, kind: TruckingHaulierSignal, text: string) => (urgent ? urgentSignal : attentionSignal)(RANK[kind], text, kind) as Tag;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const OTHER = { work: [], workTotal: 0, haulierId: null };

/** An open trip or partner delivery as it is shown, with where it leads. */
export const openWorkShown = (w: OpenWorkItem): TruckingOpenWork => ({ ref: w.ref, day: w.day, status: w.status, runsOn: w.confirmed || w.status === "IN_TRANSIT", href: w.kind === "TRIP" ? `/trucking/trips/${w.id}` : `/trucking/consignments/${w.id}` });

/** Lately, how the haulier did (reports.repository, the figures of the haulier scorecard). */
export interface HaulierMarks {
  /** Orders confirmed, of those answered or left without an answer */
  accepted: { of: number; n: number };
  /** Deliveries on time, of those that can be judged */
  onTime: { of: number; n: number };
  noShows: number;
  /** Trips taken off it because it let us down */
  takenOff: number;
}

export interface HaulierFacts {
  haulier: Pick<HaulierListItem, "customerId" | "companyName" | "issues" | "insuranceValidTo" | "licenceValidTo" | "inUse">;
  /** What it has open, the soonest first */
  work: readonly OpenWorkItem[];
  /** Who blocked it, when and why; null when not blocked by a manager */
  block: { by: string | null; at: Date | null; reason: string } | null;
  unpaidInvoices: number;
  marks: HaulierMarks | null;
}

/** An insurance or licence that ended, ends before a trip it already has, or ends soon. */
function paperTag(what: string, validTo: string | null, missing: boolean, work: readonly OpenWorkItem[], today: string): Tag[] {
  if (missing) return work.length ? [tag(true, "papers", `No ${what.toLowerCase()} on file, ${plural(work.length, "job")} open`)] : [];
  if (!validTo) return [];
  const day = formatDay(validTo);
  const past = validTo < today;
  if (past && work.length) return [tag(true, "papers", `${what} ended ${day}, ${plural(work.length, "job")} open`)];
  if (past) return validTo >= addDays(today, -ENDED_SHOWN_DAYS) ? [tag(false, "papers", `${what} ended ${day}: it takes no new trip`)] : [];
  const after = work.filter((w) => w.day > validTo).length;
  if (after) return [tag(true, "papers", `${what} ends ${day}, before ${plural(after, "job")} it already has`)];
  return validTo <= addDays(today, ENDS_SOON_DAYS) ? [tag(validTo <= addDays(today, ENDS_URGENT_DAYS), "papers", `${what} ends ${day}`)] : [];
}

function scoreTags(m: HaulierMarks): Tag[] {
  const percent = (x: { of: number; n: number }) => (x.of >= SCORE.least ? (x.n / x.of) * 100 : null);
  // Rounded down: 79.6 % is under 80 %, and must not read "80 %".
  const shown = (x: { of: number; n: number }) => `${Math.floor((x.n / x.of) * 100)} %`;
  const accepted = percent(m.accepted);
  const onTime = percent(m.onTime);
  return [
    m.noShows > 0 && `Did not come${m.noShows > 1 ? ` ${m.noShows} times` : ""}`,
    m.takenOff >= SCORE.letDown && `Let us down ${m.takenOff} times: trips taken off it`,
    accepted !== null && accepted < SCORE.accepted && `Accepted ${shown(m.accepted)} of ${m.accepted.of} orders`,
    onTime !== null && onTime < SCORE.onTime && `On time ${shown(m.onTime)} of ${m.onTime.of} deliveries`,
  ].flatMap((text) => (text ? [tag(false, "scorecard", text)] : []));
}

/** One row per haulier, with everything about it. */
export function haulierItem({ haulier: h, work, block, unpaidInvoices, marks }: HaulierFacts, today: string): HaulierItem | null {
  if (!h.inUse && !work.length && !unpaidInvoices) return null;
  const issue = (code: HaulierIssueCode) => h.issues.find((i) => i.code === code);
  const tags: Tag[] = [];
  if (issue("screening_match")) tags.push(tag(true, "sanctions", "On a sanctions list"));
  else if (issue("screening_possible_match")) tags.push(tag(true, "sanctions", "Possibly on a sanctions list"));
  if (issue("blocked") && work.length) tags.push(tag(true, "blocked", `Blocked with ${plural(work.length, "job")} open`));
  if (issue("vat_unreliable")) tags.push(tag(true, "vat", "Unreliable VAT payer"));
  else if (issue("vat_check_due") && unpaidInvoices) tags.push(tag(false, "vat", `${issue("vat_check_due")!.message}, ${plural(unpaidInvoices, "invoice")} unpaid`));
  tags.push(...paperTag("Insurance", h.insuranceValidTo, !!issue("missing_insurance"), work, today));
  tags.push(...paperTag("Licence", h.licenceValidTo, !!issue("missing_licence"), work, today));
  if (marks) tags.push(...scoreTags(marks));
  if (!tags.length) return null;
  const aboutWork = tags.some((t) => ABOUT_WORK.includes(t.kind));
  const note = [
    block && `Blocked${block.at ? ` ${formatDay(businessDay(block.at))}` : ""}${block.by ? ` by ${block.by}` : ""}${block.reason ? `: ${block.reason}` : ""}`,
    issue("pending_approval") && "A change of its profile waits for a manager's approval",
  ];
  return {
    row: {
      id: `haulier:${h.customerId}`,
      ref: h.companyName,
      note: note.filter(Boolean).join(" · "),
      href: `/trucking/hauliers/${h.customerId}`,
      work: aboutWork ? work.slice(0, WORK_NAMED).map(openWorkShown) : [],
      workTotal: aboutWork ? work.length : 0,
      haulierId: h.customerId,
    },
    tags,
    order: work[0]?.day ?? "9999",
  };
}

/** A buy list that ends with nothing after it, or with days between (the rule the customers' lists have). */
export function listItem(e: ListEnding, haulierName: string): HaulierItem {
  const after = e.nextFrom ? `, the next version starts only ${formatDay(e.nextFrom)}` : ", no next version";
  return {
    row: { ...OTHER, id: `list:${e.versionId}`, ref: e.name, note: [haulierName, e.daysLeft < 0 ? "the haulier has no price now" : "without a valid version the haulier has no price"].filter(Boolean).join(" · "), href: `/trucking/tariffs/${e.tariffId}` },
    tags: [tag(e.daysLeft <= ENDS_URGENT_DAYS, "lists", `Buy list ${e.daysLeft < 0 ? "ended" : "ends"} ${formatDay(e.endsOn)}${after}`)],
    order: e.endsOn,
  };
}

const firstOfNext = (day: string): string => `${addDays(`${day.slice(0, 7)}-28`, 4).slice(0, 7)}-01`;

/** The day from which the next month's fuel index is asked for, and that month's first day. */
export function nextFuelMonth(today: string, holidays: readonly string[]): { first: string; ask: boolean } {
  const first = firstOfNext(today);
  let from = first;
  for (let i = 0; i < FUEL_WORKING_DAYS; i++) from = previousWorkingDay(from, holidays);
  return { first, ask: today >= from };
}

/**
 * The fuel index of this month missing, or of the next one just before it starts, while a price list charges fuel by it.
 * Prices go on meanwhile with the last month set, or with none (D24 (a): said, never refused).
 */
export function fuelItems(months: readonly FuelIndexMonth[], lists: { now: number; next: number }, today: string, holidays: readonly string[]): HaulierItem[] {
  const item = (day: string, urgent: boolean, count: number): HaulierItem[] => {
    const month = day.slice(0, 7);
    if (!count || months.some((m) => m.month === month)) return [];
    const used = fuelIndexFor([...months], day);
    const last = months.filter((m) => m.month < month).map((m) => m.month).sort().at(-1);
    return [
      {
        row: {
          ...OTHER,
          id: `fuel:${month}`,
          ref: `Fuel index ${monthName(month)}`,
          note: `${plural(count, "price list charges", "price lists charge")} fuel by it. Until it is set, ${used && last ? `${monthName(last)}'s ${used.percent} % is used` : "no fuel surcharge is charged"}`,
          href: "/trucking/settings",
        },
        tags: [tag(urgent, "fuel", urgent ? "Not set for this month" : "Not set for next month")],
        order: month,
      },
    ];
  };
  const next = nextFuelMonth(today, holidays);
  return [...item(today, true, lists.now), ...(next.ask ? item(next.first, false, lists.next) : [])];
}

const spaced = (postcode: string) => (/^\d{5}$/.test(postcode) ? `${postcode.slice(0, 3)} ${postcode.slice(3)}` : postcode);

/** A lane no haulier priced lately, with the bookings and quotes on it since (rateGap.repository demandSince). */
export interface LaneAsked {
  scope: TariffScope;
  postcode: string;
  /** The levels nobody priced */
  levels: string[];
  /** `agreed`: bought at a price agreed by hand; `priced`: a haulier's list priced it after all */
  bookings: { quoteNumber: string | null; day: string; agreed: boolean; priced: boolean }[];
  quotes: { number: string; day: string }[];
}

export interface LaneDemand {
  scope: TariffScope;
  postcode: string;
  levels: string[];
  bookings: number;
  agreed: number;
  /** Quotes not booked, or not yet */
  quotes: number;
  lastDay: string;
}

/** Each booking and each quote once per lane, a booked quote as its booking; the lanes wanted often enough only. */
export function laneDemand(lanes: readonly LaneAsked[]): LaneDemand[] {
  return lanes.flatMap((lane) => {
    const bookings = lane.bookings.filter((b) => !b.priced);
    const booked = new Set(lane.bookings.map((b) => b.quoteNumber).filter(Boolean));
    const open = lane.quotes.filter((x) => !booked.has(x.number));
    const quotes = new Set(open.map((x) => x.number)).size;
    if (bookings.length + quotes < GAP_TIMES) return [];
    const lastDay = [...bookings, ...open].map((x) => x.day).sort().at(-1)!;
    return [{ scope: lane.scope, postcode: lane.postcode, levels: lane.levels, bookings: bookings.length, agreed: bookings.filter((b) => b.agreed).length, quotes, lastDay }];
  });
}

/** The lanes no haulier prices: one row for a destination, whatever the service levels wanted with it. */
export function gapItems(lanes: readonly LaneDemand[], label: (level: string) => string): HaulierItem[] {
  return lanes.map((g) => {
    const wanted = [g.bookings && plural(g.bookings, "booking"), g.quotes && plural(g.quotes, "quote")].filter(Boolean).join(" and ");
    return {
      row: { ...OTHER, id: `gap:${g.scope}:${g.postcode}`, ref: `${g.scope} to ${spaced(g.postcode)}`, note: [g.levels.map(label).join(", "), `last on ${formatDay(g.lastDay)}`].filter(Boolean).join(" · "), href: "/trucking?tab=tariffs&side=buy" },
      tags: [tag(false, "gaps", `No haulier prices it: ${wanted} in ${GAP_DAYS} days${g.agreed ? `, ${g.agreed} bought at an agreed price` : ""}`)],
      // The most wanted first.
      order: String(1e9 - g.bookings - g.quotes),
    };
  });
}

/** The daily VAT register check did not get through last time: the hauliers' VAT state may be out of date. */
export const vatRunItem = (run: { lastRunAt: Date; failed: boolean } | null, today: string): HaulierItem | null =>
  // A run older than yesterday's is no news: nothing has been owed since, so the company was not checked again.
  run?.failed && businessDay(run.lastRunAt) >= addDays(today, -1)
    ? {
        row: { ...OTHER, id: "vatRun", ref: "VAT register", note: "Hauliers we owe were not checked. It runs again tomorrow; a haulier's page checks it at once", href: "/trucking?tab=hauliers" },
        tags: [tag(false, "vat", `The daily check of ${formatDay(businessDay(run.lastRunAt))} failed`)],
        order: "",
      }
    : null;

const LANES_NAMED = 20;

/** The share of the biggest haulier, and the lanes one haulier drives alone; null when nothing cost anything. */
export function haulierDependence(
  spend: readonly { haulierId: string; haulierName: string; costCzk: number }[],
  lanes: readonly { scope: TariffScope; postcode: string; haulierId: string; haulierName: string; deliveries: number }[],
  nameOf: (id: string) => string | undefined,
): TruckingHaulierDependence | null {
  const total = spend.reduce((sum, h) => sum + h.costCzk, 0);
  const top = [...spend].sort((a, b) => b.costCzk - a.costCzk || a.haulierId.localeCompare(b.haulierId))[0];
  if (!top || total <= 0) return null;
  const share = (top.costCzk / total) * 100;
  const alone = [...lanes].sort((a, b) => b.deliveries - a.deliveries || a.postcode.localeCompare(b.postcode));
  return {
    haulierId: top.haulierId,
    name: nameOf(top.haulierId) ?? top.haulierName,
    percent: Math.floor(share),
    high: share > DEPENDENCE_PERCENT,
    lanes: alone.slice(0, LANES_NAMED).map(({ haulierName, ...l }) => ({ ...l, name: nameOf(l.haulierId) ?? haulierName })),
    lanesTotal: alone.length,
  };
}

/** The most rows a card carries; its count is always the whole. */
export const HAULIER_ROW_LIMIT = 200;

/** The two cards and the tiles, as moneyCards: the tiles count everything, `only` narrows the cards before they are cut. */
export function haulierCards(
  items: readonly HaulierItem[],
  only: TruckingHaulierSignal | null,
  unread: ReadonlySet<TruckingHaulierSignal>,
): { signals: Record<TruckingHaulierSignal, number | null>; urgent: TruckingHaulierRows; attention: TruckingHaulierRows } {
  const of = (kind: TruckingHaulierSignal) => items.filter((i) => i.tags.some((t) => t.kind === kind));
  const signals = Object.fromEntries(HAULIER_SIGNALS.map((kind) => [kind, unread.has(kind) ? null : of(kind).length])) as Record<TruckingHaulierSignal, number | null>;
  // Sorting is stable: among equals the cards keep this order.
  const rows = [...(only ? of(only) : items)].sort((a, b) => a.order.localeCompare(b.order) || a.row.ref.localeCompare(b.row.ref, "cs")).flatMap((i) => rankRow<TruckingHaulierRow>(i.row, i.tags) ?? []);
  const card = (pick: (r: RankedRow<TruckingHaulierRow>) => boolean) => cockpitCard(rows.filter(pick), HAULIER_ROW_LIMIT, () => 0);
  return { signals, urgent: card((r) => r.urgent), attention: card((r) => !r.urgent) };
}
