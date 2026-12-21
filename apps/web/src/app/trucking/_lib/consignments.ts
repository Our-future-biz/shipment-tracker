import type {
  ConsignmentDetail,
  ConsignmentListItem,
  ConsignmentScope,
  ConsignmentStatus,
  ConsignmentView,
  StampKind,
  TripCancelCause,
  TripDetail,
  TripStatus,
} from "@/hooks/useTruckingConsignments";
import type { Tone } from "@/components/Badge";
import type { interfaces } from "@/lib/api/client";
import { businessDateTime } from "@/lib/date";
import { formatMoney, formatPercent, formatQty } from "./tariffs";
import { consignmentHref, jobConsignmentsHref, tripHref } from "@/lib/truckingLinks";
export { consignmentHref, jobConsignmentsHref, tripHref };

/**
 * The job of a consignment, opened on its Costs Breakdown, where Trucking's selling and buying lines
 * land. The job page has no Trucking tab: "?tab=trucking" fell back to Shipment Details (user council T12).
 */
export const jobCostsHref = (shipmentId: string) => `/shipments/${encodeURIComponent(shipmentId)}?tab=costs`;

// Pure helpers of the consignment and trip screens: status words and colours, the lifecycle, what
// needs attention, and which actions a consignment allows now (and why not). Tested in
// consignments.test.ts.

export interface StatusChip {
  label: string;
  tone: Tone;
  hint: string;
}

export const CONSIGNMENT_STATUS_CHIP: Record<ConsignmentStatus, StatusChip> = {
  BOOKED: { label: "Booked", tone: "", hint: "Waiting for a trip and a haulier" },
  PLANNED: { label: "Planned", tone: "b", hint: "On a trip with a haulier; the transport order is not recorded as sent yet" },
  ORDERED: { label: "Ordered", tone: "a", hint: "Transport order recorded as sent (you send the PDF to the haulier); waiting for the haulier to confirm" },
  CONFIRMED: { label: "Confirmed", tone: "i", hint: "The haulier confirmed the transport order" },
  PICKED_UP: { label: "Picked up", tone: "i", hint: "Picked up at the pick-up site, on its way" },
  AT_HUB: { label: "At our warehouse", tone: "i", hint: "Gated in at our warehouse (confirmed by the warehouse)" },
  ON_LINEHAUL: { label: "On line haul", tone: "b", hint: "Gone out of our warehouse on the line haul to the partner's depot" },
  OUT_FOR_DELIVERY: { label: "Out for delivery", tone: "b", hint: "Gone out of our warehouse for delivery" },
  DELIVERED: { label: "Delivered", tone: "b", hint: "Delivered; waiting for the proof of delivery (POD)" },
  POD_RECEIVED: { label: "POD received", tone: "g", hint: "The signed proof of delivery is in" },
  READY_TO_BILL: { label: "Ready to bill", tone: "g", hint: "Every consignment of the job has its POD; the job is in Billing" },
  CANCELLED: { label: "Cancelled", tone: "r", hint: "Cancelled before the pick-up, with a reason" },
};

export const TRIP_STATUS_CHIP: Record<TripStatus, StatusChip> = {
  // "Planned", as its consignment reads in this state (user council T15: "Draft" beside "Planned" read as two states).
  DRAFT: { label: "Planned", tone: "", hint: "Haulier chosen; the transport order is not recorded as sent yet" },
  ORDERED: { label: "Ordered", tone: "a", hint: "Transport order recorded as sent (you send the PDF to the haulier); waiting for the haulier to confirm" },
  CONFIRMED: { label: "Confirmed", tone: "i", hint: "The haulier confirmed the transport order" },
  IN_TRANSIT: { label: "In transit", tone: "b", hint: "Picked up, not yet delivered" },
  DONE: { label: "Done", tone: "g", hint: "Delivered" },
  CANCELLED: { label: "Cancelled", tone: "r", hint: "Cancelled or its haulier swapped before the pick-up; its consignment went back to Booked" },
};

// ---- dispatchers and managers (Owl Council 3, M2 · R6, D7) ---------------------------------------

/** Why a trip is cancelled or its haulier swapped: asked every time; "The haulier let us down" counts on its scorecard. */
export const TRIP_CANCEL_CAUSES: { value: TripCancelCause; label: string; hint: string }[] = [
  { value: "HAULIER", label: "The haulier let us down", hint: "No truck, turned it down, late or not answering — counts on its scorecard" },
  { value: "CUSTOMER", label: "The customer changed it", hint: "Called off, moved or changed by the customer" },
  { value: "OURS", label: "Our change", hint: "A better haulier or price, or our mistake" },
  { value: "OTHER", label: "Another reason", hint: "Say what in the reason" },
];

export const TRIP_CANCEL_CAUSE_LABEL: Record<TripCancelCause, string> = Object.fromEntries(TRIP_CANCEL_CAUSES.map((c) => [c.value, c.label])) as Record<TripCancelCause, string>;

/** A trip is cancelled, or its haulier swapped, by any user until the pick-up (an LTL trip: until the truck leaves). */
export function tripCancelState(trip: Pick<TripDetail, "status" | "kind">): ActionState {
  if (trip.status === "CANCELLED") return no("Already cancelled");
  if (trip.status === "IN_TRANSIT" || trip.status === "DONE") return no(trip.kind === "FTL" ? "Picked up — the trip can no longer be cancelled" : "The truck has left — the trip can no longer be cancelled");
  return yes;
}

/** The cause the dialog starts with: the haulier's, when it turned the transport order down. */
export const defaultCancelCause = (trip: Pick<TripDetail, "transportOrder">): TripCancelCause | null => (trip.transportOrder?.rejectedAt ? "HAULIER" : null);

export const OWN_MARGIN_TEXT = "You booked it, planned its trip or last changed its price: another manager approves it (nobody approves their own margin)";

/**
 * Why nothing moves a changed order on (Test Council S10-01): the new send runs the ADR, cover and
 * screening checks on the order as it now reads, and the haulier confirms that one.
 */
export const ORDER_CHANGED_TEXT = "Changed after it was sent — record it as sent again first";

/**
 * The haulier's sanctions hit as Needs attention says it ("Bravo Trans: its sanctions screening found
 * a match"), or null: Picked up is then a manager's stamp, with the reason (Test Council S10-Q1).
 */
export const haulierHitText = (needsAttention: readonly string[]): string | null =>
  needsAttention.find((r) => !r.startsWith("Customer:") && /: its sanctions screening found a (possible )?match$/.test(r)) ?? null;

const NOT_PAPERS: readonly string[] = ["blocked", "screening_match", "screening_possible_match"];

/**
 * Whether the haulier confirmed its transport order: now, or before our own change of the order cleared it (kept on
 * the order's copy, `confirmationKept`; the server's lib/orderCopies). Either is work it accepted, which a block does not
 * stop: the papers and the block are not asked of it, as the server does not ask them.
 */
export const orderConfirmed = (order: { confirmedAt?: string | null; confirmationKept?: boolean } | null | undefined): boolean => !!order?.confirmedAt || !!order?.confirmationKept;

/**
 * What keeps the haulier's transport order from going out or being printed, as the server says it (transportOrder.service
 * blockIssuesFor), or null: its block issues, but a manager's block not on an order that runs - confirmed, or goods taken
 * all the same - as a block stops new work only (Council Outlay 16, D25 (c)). An order turned round to the sender after
 * the pick-up still reaches the driver.
 */
export function orderStopsText(trip: { haulierStatus: string; haulierIssues?: readonly { code: string; severity: string; message: string }[] }, running: boolean): string | null {
  if (trip.haulierStatus !== "blocked") return null;
  const stops = (trip.haulierIssues ?? []).filter((i) => i.severity === "block" && !(running && i.code === "blocked"));
  if (stops.length) return stops.map((i) => i.message).join("; ");
  return running ? null : "see its page";
}

/**
 * What the list and the consignment page say when the public holidays at the stops abroad could not be read: a pick-up
 * or delivery on one is then not flagged in Needs attention, so the check not made is named, never taken as no holiday.
 * Null when they were read, or before the answer is in.
 */
export function stopDaysUnreadText(stopDaysKnown: boolean | null | undefined): string | null {
  return stopDaysKnown === false ? "The public holidays at the stops abroad could not be read just now: a pick-up or delivery on one is not flagged here." : null;
}

/**
 * The haulier's papers that stop its confirmation ("Bravo Trans: Insurance expired…"), or null: a manager records it or
 * stamps Picked up all the same, with the reason (Owl Council 4, K2). A block and a sanctions hit have their own way.
 */
export function paperStopsText(trip: { haulierName: string; haulierIssues: readonly { code: string; severity: string; message: string }[] }): string | null {
  const stops = trip.haulierIssues.filter((i) => i.severity === "block" && !NOT_PAPERS.includes(i.code));
  return stops.length ? `${trip.haulierName}: ${stops.map((i) => i.message).join("; ")}` : null;
}

type PickupOrder = Pick<TripDetail, "status" | "haulierName" | "haulierIssues" | "transportOrder" | "stamps">;

/** The pick-up run whose order the server looks at when an LTL consignment waiting for its pick-up is stamped Picked up; null when there is none. */
export const pickupRunId = (c: Pick<ConsignmentDetail, "scope" | "status" | "legs">): string | null =>
  c.scope === "LTL" && c.status === "ORDERED" ? (c.legs.find((l) => l.kind === "PICKUP" && l.tripId)?.tripId ?? null) : null;

/**
 * The haulier's ended papers a manager's Picked up needs a reason for, or null: of the order the goods go on - a full
 * truck's trip, an LTL consignment's pick-up run - while its haulier has not confirmed it and it has not left (the
 * server's unconfirmedOrderOf).
 */
export const pickupPapersText = (order: PickupOrder | null): string | null =>
  order && order.status !== "CANCELLED" && !order.stamps.departed && !orderConfirmed(order.transportOrder) ? paperStopsText(order) : null;

/** The main road of a consignment, in order; Cancelled is a side state shown apart. */
export const CONSIGNMENT_FLOW: Exclude<ConsignmentStatus, "CANCELLED">[] = [
  "BOOKED",
  "PLANNED",
  "ORDERED",
  "CONFIRMED",
  "PICKED_UP",
  "DELIVERED",
  "POD_RECEIVED",
  "READY_TO_BILL",
];

/** The road of an LTL consignment: through our warehouse; the haulier confirms the trip, not the consignment. */
export const LTL_FLOW: Exclude<ConsignmentStatus, "CANCELLED">[] = [
  "BOOKED",
  "PLANNED",
  "ORDERED",
  "PICKED_UP",
  "AT_HUB",
  "ON_LINEHAUL",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "POD_RECEIVED",
  "READY_TO_BILL",
];

/** Every status of both roads in one order, so FTL and LTL rank alike. */
const STATUS_ORDER: Exclude<ConsignmentStatus, "CANCELLED">[] = [
  "BOOKED",
  "PLANNED",
  "ORDERED",
  "CONFIRMED",
  "PICKED_UP",
  "AT_HUB",
  "ON_LINEHAUL",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "POD_RECEIVED",
  "READY_TO_BILL",
];

/** Position on the main road; Cancelled is -1. */
export const statusRank = (status: ConsignmentStatus): number => STATUS_ORDER.indexOf(status as Exclude<ConsignmentStatus, "CANCELLED">);

export const STAMP_LABELS: Record<StampKind, string> = {
  confirmed: "Confirmed",
  pickedUp: "Picked up",
  delivered: "Delivered",
  podReceived: "POD received",
};

export const STAMP_KINDS: StampKind[] = ["confirmed", "pickedUp", "delivered", "podReceived"];

/** The stamps a consignment shows: an LTL consignment is not confirmed on its own (its trips are). */
export const stampKindsFor = (scope: ConsignmentDetail["scope"] | undefined): StampKind[] => (scope === "LTL" ? STAMP_KINDS.filter((k) => k !== "confirmed") : STAMP_KINDS);

type Stamps = ConsignmentDetail["stamps"];

/** A stamp of a consignment, or null; the API may leave out a kind that was never stamped. */
export const stampOf = (stamps: Stamps, kind: StampKind) => stamps[kind] ?? null;

/** The lifecycle as the shared strip draws it (the Warehouse's LifecycleStrip): every step, done or not, with its time. */
export function consignmentLifecycle(
  c: Pick<ConsignmentDetail, "status" | "createdAt" | "stamps" | "tripId" | "podReceivedAt"> & Partial<Pick<ConsignmentDetail, "scope" | "gateInAt" | "legs" | "lastTripId">>,
  trip?: Pick<TripDetail, "transportOrder"> | null,
): interfaces.GatePositionLifecycle {
  const rank = statusRank(c.status);
  const order = trip?.transportOrder ?? null;
  // LTL: the line haul is a step only when the consignment has one.
  const flow = c.scope === "LTL" ? LTL_FLOW.filter((s) => s !== "ON_LINEHAUL" || (c.legs ?? []).some((l) => l.kind === "LINEHAUL")) : CONSIGNMENT_FLOW;
  const reachedAt: Record<(typeof STATUS_ORDER)[number], string | null> = {
    BOOKED: c.createdAt,
    PLANNED: null,
    ORDERED: order?.sentAt ?? null,
    CONFIRMED: stampOf(c.stamps, "confirmed")?.at ?? order?.confirmedAt ?? null,
    PICKED_UP: stampOf(c.stamps, "pickedUp")?.at ?? null,
    AT_HUB: c.gateInAt ?? null,
    ON_LINEHAUL: null,
    OUT_FOR_DELIVERY: null,
    DELIVERED: stampOf(c.stamps, "delivered")?.at ?? null,
    POD_RECEIVED: stampOf(c.stamps, "podReceived")?.at ?? c.podReceivedAt,
    READY_TO_BILL: null,
  };
  // A cancelled consignment keeps what it reached: its stamps, and the trip it still had (or was cancelled with) - and
  // every step before the furthest one reached.
  const reached = (stage: (typeof flow)[number]) => stage === "BOOKED" || (stage === "PLANNED" && (!!c.tripId || !!c.lastTripId)) || !!reachedAt[stage];
  const furthest = rank >= 0 ? -1 : Math.max(...flow.map((stage, i) => (reached(stage) ? i : -1)));
  const steps = flow.map((stage, i) => {
    const done = rank >= 0 ? statusRank(stage) <= rank : i <= furthest;
    return { stage, label: CONSIGNMENT_STATUS_CHIP[stage].label, at: done ? reachedAt[stage] : null, done };
  });
  return {
    stage: c.status,
    label: CONSIGNMENT_STATUS_CHIP[c.status].label,
    at: rank >= 0 ? reachedAt[STATUS_ORDER[rank]!] : null,
    refused: false,
    steps,
  };
}

/** "Pick-up today and no trip +1": the first reason and how many more, or null. */
export function attentionSummary(reasons: readonly string[]): { first: string; more: number } | null {
  if (!reasons.length) return null;
  return { first: reasons[0]!, more: reasons.length - 1 };
}

/** The views the chips filter by; the tiles' own views, and those of Trucking → Managers, belong to their tiles. */
export type ChipView = Exclude<ConsignmentView, "openFtl" | "pickupPassed" | "pickupNext" | "notConfirmed" | "late" | keyof typeof MANAGERS_VIEWS>;

/** Quick filters of the Consignments tab (?view=); the server counts and filters them. */
export const CONSIGNMENT_CHIPS: { id: ChipView; label: string; hint: string; danger?: boolean }[] = [
  { id: "attention", label: "Needs attention", hint: "Something is late or missing: no trip close to the pick-up, no confirmation, a delivery exception not decided, no POD, a margin waiting for approval", danger: true },
  { id: "pickupToday", label: "Pick-up today", hint: "Planned to be picked up today (Prague)" },
  { id: "deliveryToday", label: "Delivery today", hint: "Promised for delivery today (Prague), and the late ones not delivered yet: they stay after midnight" },
  { id: "avizacePending", label: "Delivery notice pending", hint: "B2C or the delivery stop asks for a delivery notice, and none is recorded yet" },
  { id: "openExceptions", label: "Open exceptions", hint: "A delivery exception not yet decided and closed — keeps the consignment from Ready to bill", danger: true },
  { id: "podMissing", label: "POD missing", hint: "Delivered more than 2 working days ago, and the proof of delivery is not in yet", danger: true },
  { id: "readyToBill", label: "Ready to bill", hint: "Every consignment of the job has its POD" },
];

/** The tiles over the Consignments grid: counts from the server, each opening the server view that counted it. */
// Counted by working day, as Shipments → Managers (Owl Council 3, R3): on a Friday "next working day" is Monday.
export const CONSIGNMENT_TILES: {
  id: "openFtlWithoutHaulier" | "pickupPassed" | "notConfirmed" | "pickupToday" | "pickupNext" | "late";
  label: string;
  hint: string;
  view: ConsignmentView;
}[] = [
  { id: "openFtlWithoutHaulier", label: "Open FTL without haulier", hint: "Booked FTL consignments not yet on a trip", view: "openFtl" },
  // The dispatcher's most urgent case gets its own count (User Council T6, mock council R23).
  { id: "pickupPassed", label: "Pick-up date passed", hint: "The pick-up day has gone and no truck is ordered: no trip yet, or its transport order not sent", view: "pickupPassed" },
  { id: "notConfirmed", label: "Consignments not confirmed", hint: "FTL consignments whose transport order is sent and the haulier has not confirmed it (or rejected it). The Trips tab counts trips, the LTL runs too", view: "notConfirmed" },
  { id: "pickupToday", label: "Pick-up today", hint: "Planned to be picked up today (Prague)", view: "pickupToday" },
  { id: "pickupNext", label: "Pick-up next working day", hint: "Planned for the days up to the next working day — on a Friday, Saturday to Monday", view: "pickupNext" },
  { id: "late", label: "Late", hint: "The promised delivery day has passed and it is not delivered", view: "late" },
];

/** "by 2 working days ahead", the days the server's list judges by; "soon" before its answer is in. */
const soonText = (soonDays: number | null) => (soonDays === null ? "soon" : `by ${soonDays} working day${soonDays === 1 ? "" : "s"} ahead`);

/** The views with no chip or tile on the list: the list tiles of Trucking → Managers open them, and the list says so. */
const MANAGERS_VIEWS = {
  onRoad: () => "on the road",
  atWarehouse: () => "at our warehouse",
  adrSoon: (soonDays: number | null) => `with dangerous goods (ADR), picking up ${soonText(soonDays)}`,
  expressSoon: (soonDays: number | null) => `Express, picking up ${soonText(soonDays)}`,
} satisfies Partial<Record<ConsignmentView, (soonDays: number | null) => string>>;

/**
 * What the list is narrowed to by an address and shows no chip or tile for ("FTL consignments, on the road"); null when
 * nothing is. `soonDays`: how far ahead the ADR and Express views look, from the list's answer (null before it is in).
 */
export function narrowedText({ view, status, scope }: { view: ConsignmentView | null; status: ConsignmentStatus | null; scope: ConsignmentScope | null }, soonDays: number | null): string | null {
  const where = [status && `with status ${CONSIGNMENT_STATUS_CHIP[status].label}`, view && view in MANAGERS_VIEWS && MANAGERS_VIEWS[view as keyof typeof MANAGERS_VIEWS](soonDays)].filter(Boolean);
  if (!scope && !where.length) return null;
  return [`${scope ? `${scope} ` : ""}consignments`, ...where].join(", ");
}

/** The view a ?view= value names (a chip's, a tile's or a Managers tile's), or null for none or an unknown one. */
export function consignmentViewOf(param: string | null): ConsignmentView | null {
  const views: ConsignmentView[] = [...CONSIGNMENT_CHIPS.map((c) => c.id), ...CONSIGNMENT_TILES.map((t) => t.view), ...(Object.keys(MANAGERS_VIEWS) as ConsignmentView[])];
  return views.find((v) => v === param) ?? null;
}

/** "12 pallet places · 1 250.5 kg · ADR": a consignment's load in a line, numbers formatted. */
export function loadText(c: Pick<ConsignmentListItem, "palletPlaces" | "weightKg" | "adr">): string {
  const places = `${formatQty(c.palletPlaces)} ${c.palletPlaces === 1 ? "pallet place" : "pallet places"}`;
  return [places, `${formatQty(c.weightKg)} kg`, c.adr ? "ADR" : ""].filter(Boolean).join(" · ");
}

/** The Consignments tab showing only one job's consignments (?job= is the job's shipment id). */

/** The margin as a line: "1 250 CZK · 12.5 %"; "—" when not known yet (no buy price). */
export function marginText(c: Pick<ConsignmentListItem, "marginCzk" | "marginPercent">): string {
  if (c.marginCzk == null) return "—";
  return c.marginPercent == null ? formatMoney(c.marginCzk, "CZK") : `${formatMoney(c.marginCzk, "CZK")} · ${formatPercent(c.marginPercent)}`;
}

type BuyFacts = Pick<ConsignmentListItem, "buyCzk" | "buyReal" | "buyInvoiceNumbers">;

/** Where the buy comes from, as the Reports count it: "real" (approved haulier invoices), "partly real" or "estimate"; "" without a buy. */
export function buySource(c: BuyFacts): "real" | "partly real" | "estimate" | "" {
  if (c.buyCzk == null) return "";
  if (c.buyReal) return "real";
  return c.buyInvoiceNumbers.length ? "partly real" : "estimate";
}

/** "Buy (real, invoice TEST-PINV-001)" · "Buy (partly real, invoices A, B)" · "Buy (estimate)" · "Buy" without a buy. */
export function buyLabel(c: BuyFacts): string {
  const source = buySource(c);
  if (!source) return "Buy";
  if (source === "estimate") return "Buy (estimate)";
  const n = c.buyInvoiceNumbers;
  return `Buy (${source}, ${n.length > 1 ? "invoices" : "invoice"} ${n.join(", ")})`;
}

/**
 * The Money card's buy, CZK, and the haulier's price in its foreign currency (the trip's toPay): beside the buy only
 * when both are the same figure - the buy is the trip's price to pay as estimated. A cost from an approved invoice,
 * accepted claims taken off or a cancelled truck's charge added make the buy another figure: the foreign price then
 * goes on its own line (`haulierPrice`). Null buy without a buy.
 */
export function buyShown(c: BuyFacts, toPay: TripDetail["toPay"] | null | undefined): { buy: string | null; haulierPrice: string | null } {
  if (c.buyCzk == null) return { buy: null, haulierPrice: null };
  const czk = formatMoney(c.buyCzk, "CZK");
  if (!toPay || toPay.currency === "CZK") return { buy: czk, haulierPrice: null };
  const foreign = formatMoney(toPay.total, toPay.currency);
  const same = buySource(c) === "estimate" && Math.abs(toPay.totalCzk - c.buyCzk) < 0.005;
  return same ? { buy: `${foreign} (${czk})`, haulierPrice: null } : { buy: czk, haulierPrice: foreign };
}

/** Whether the margin stops the transport order: below the floor and not approved by a manager. */
export const marginBlocks = (c: Pick<ConsignmentListItem, "belowFloor" | "marginApproved">) => c.belowFloor && !c.marginApproved;

export const MARGIN_REFUSED_TEXT = "A manager refused this margin — change the price, or ask again with a note, before the transport order goes out.";
/** Who refused the margin and why, as the server says it (its marginRefusedText); in general words when the refusal is not at hand. */
export const marginRefusedReason = (r: { byName: string; reason: string } | null | undefined): string =>
  r ? `Margin refused by ${r.byName || "a manager"}: “${r.reason}” — change the price, or ask again with a note for the manager` : MARGIN_REFUSED_TEXT;
export const MARGIN_BLOCK_TEXT = "The margin is below the floor — a manager must approve it before the transport order goes out.";

/** The margin's state in words, so it is not told by colour alone: "Needs approval", "Approved" or "Refused" below the floor, else null. */
export function marginState(c: Pick<ConsignmentListItem, "belowFloor" | "marginApproved" | "marginRefused">): { label: "Needs approval" | "Approved" | "Refused"; tone: Tone; hint: string } | null {
  if (!c.belowFloor) return null;
  if (c.marginRefused) return { label: "Refused", tone: "r", hint: "A manager refused this margin — change the price, or ask again with a note" };
  return c.marginApproved
    ? { label: "Approved", tone: "a", hint: "Below the margin floor — approved by a manager" }
    : { label: "Needs approval", tone: "r", hint: "Below the margin floor — needs a manager's approval before the transport order goes out" };
}

/** Why a step waits for the transport order: e-mail is off, so the order is recorded as sent. */
export const RECORD_ORDER_FIRST = "Record the transport order as sent first";

/** Whether an action can be taken now; when not, the sentence that says why (for a tooltip). */
export interface ActionState {
  allowed: boolean;
  reason: string;
}

const yes: ActionState = { allowed: true, reason: "" };
const no = (reason: string): ActionState => ({ allowed: false, reason });

export interface ConsignmentActions {
  edit: ActionState;
  /** After the pick-up only notes and references change. */
  editLimited: boolean;
  planTrip: ActionState;
  printOrder: ActionState;
  sendOrder: ActionState;
  recordConfirmation: ActionState;
  pickedUp: ActionState;
  delivered: ActionState;
  podReceived: ActionState;
  cancel: ActionState;
  approveMargin: ActionState;
  /** A manager: voids any stamp */
  voidStamp: boolean;
  /** Any user: voids the haulier's confirmation before the pick-up */
  voidConfirmation: boolean;
}

type ActionTrip = (Pick<TripDetail, "status" | "haulierStatus" | "haulierIssues" | "transportOrder"> & Partial<Pick<TripDetail, "orderChanged">>) | null;

/** What a consignment allows now, by its status, trip, margin and the user's permissions (from the server). */
export function consignmentActions(
  c: Pick<ConsignmentDetail, "status" | "tripId" | "belowFloor" | "marginApproved" | "marginRefused" | "permissions"> & Partial<Pick<ConsignmentDetail, "scope" | "selfDelivered" | "marginRefusal">>,
  trip: ActionTrip,
  hasPod: boolean,
): ConsignmentActions {
  if (c.scope === "LTL") return ltlActions(c, hasPod);
  const rank = statusRank(c.status);
  const cancelled = c.status === "CANCELLED";
  const pickedUp = rank >= statusRank("PICKED_UP");
  // Running: confirmed now, confirmed before our own change of a detail cleared it (kept on the order's copy), or picked up.
  const haulierStops = trip ? orderStopsText(trip, orderConfirmed(trip.transportOrder) || pickedUp) : null;
  const liveTrip = !!trip && trip.status !== "CANCELLED";

  const orderState = (): ActionState => {
    if (cancelled) return no("The consignment is cancelled");
    if (!c.tripId || !liveTrip) return no("Plan the trip first");
    if (rank >= statusRank("DELIVERED")) return no("Already delivered");
    if (marginBlocks(c)) return no(c.marginRefused ? marginRefusedReason(c.marginRefusal) : MARGIN_BLOCK_TEXT);
    if (haulierStops) return no(`The haulier is blocked: ${haulierStops}`);
    return yes;
  };
  const order = orderState();

  // A sent order that changed waits for its new send: no confirmation, no pick-up (Test Council S10-01).
  const orderChanged = liveTrip && !!trip.orderChanged;

  let recordConfirmation = no(RECORD_ORDER_FIRST);
  if (c.status === "ORDERED") recordConfirmation = orderChanged ? no(ORDER_CHANGED_TEXT) : yes;
  else if (rank >= statusRank("CONFIRMED")) recordConfirmation = no("Already confirmed");

  let pickedUpState = no(RECORD_ORDER_FIRST);
  if (c.status === "ORDERED" || c.status === "CONFIRMED") pickedUpState = orderChanged ? no(ORDER_CHANGED_TEXT) : yes;
  else if (pickedUp) pickedUpState = no("Already stamped");

  let delivered = no("Stamp Picked up first");
  if (c.status === "PICKED_UP") delivered = yes;
  else if (rank >= statusRank("DELIVERED")) delivered = no("Already stamped");

  let podReceived = no("Stamp Delivered first");
  if (c.status === "DELIVERED") podReceived = hasPod || c.permissions.canVoidStamp ? yes : no("Upload the POD first (a manager may stamp it without one)");
  else if (rank >= statusRank("POD_RECEIVED")) podReceived = no("Already stamped");

  let cancel = yes;
  if (cancelled) cancel = no("Already cancelled");
  else if (pickedUp) cancel = no("Picked up — it can no longer be cancelled");
  else if (!c.permissions.canCancel) cancel = no("At our warehouse — it can no longer be cancelled");

  let approveMargin = yes;
  if (!c.belowFloor) approveMargin = no("The margin is above the floor; nothing to approve");
  else if (c.marginApproved) approveMargin = no("Already approved");
  else if (c.permissions.ownMargin) approveMargin = no(OWN_MARGIN_TEXT);
  else if (!c.permissions.canApproveMargin) approveMargin = no("Only a manager can approve a margin below the floor");

  return {
    edit: cancelled ? no("The consignment is cancelled") : c.status === "READY_TO_BILL" ? no("Ready to bill — the job is in Billing") : yes,
    editLimited: pickedUp,
    planTrip: cancelled ? no("The consignment is cancelled") : c.status !== "BOOKED" || (c.tripId && liveTrip) ? no("Already on a trip") : yes,
    printOrder: order,
    // After the pick-up only an order that changed (Return to sender, a new delivery place) goes out again;
    // the server keeps the haulier's confirmation on that send.
    sendOrder: order.allowed && rank > statusRank("CONFIRMED") && !orderChanged ? no("Already picked up") : order,
    recordConfirmation: cancelled ? no("The consignment is cancelled") : recordConfirmation,
    pickedUp: cancelled ? no("The consignment is cancelled") : pickedUpState,
    delivered: cancelled ? no("The consignment is cancelled") : delivered,
    podReceived: cancelled ? no("The consignment is cancelled") : podReceived,
    cancel,
    approveMargin,
    voidStamp: c.permissions.canVoidStamp && !cancelled,
    voidConfirmation: c.permissions.canVoidConfirmation && !cancelled,
  };
}

export const LTL_PLANNING_TEXT = "LTL legs are planned on the Planning tab";
const LTL_ORDER_TEXT = "An LTL consignment's transport orders go per trip — open the trip from its legs";

/** What an LTL consignment allows: its legs are planned and ordered per trip; the warehouse stamps gate-in and gate-out. */
function ltlActions(c: Pick<ConsignmentDetail, "status" | "belowFloor" | "marginApproved" | "permissions"> & Partial<Pick<ConsignmentDetail, "selfDelivered">>, hasPod: boolean): ConsignmentActions {
  const rank = statusRank(c.status);
  const cancelled = c.status === "CANCELLED";
  const pickedUp = rank >= statusRank("PICKED_UP");
  const ifLive = (state: ActionState) => (cancelled ? no("The consignment is cancelled") : state);

  let pickedUpState = no("Record the pick-up run's transport order as sent first");
  if (c.selfDelivered) pickedUpState = no("The customer brings the goods to our warehouse");
  else if (pickedUp) pickedUpState = no("Already stamped");
  else if (c.status === "ORDERED") pickedUpState = yes;

  // Delivered only once the goods left our warehouse: the gate-out, or the delivery run (line haul) departed.
  let delivered = no("Waits for the goods to leave our warehouse: the gate-out, or the delivery run's departure");
  if (rank >= statusRank("DELIVERED")) delivered = no("Already stamped");
  else if (c.status === "ON_LINEHAUL" || c.status === "OUT_FOR_DELIVERY") delivered = yes;

  let podReceived = no("Stamp Delivered first");
  if (c.status === "DELIVERED") podReceived = hasPod || c.permissions.canVoidStamp ? yes : no("Upload the POD first (a manager may stamp it without one)");
  else if (rank >= statusRank("POD_RECEIVED")) podReceived = no("Already stamped");

  let cancel = yes;
  if (cancelled) cancel = no("Already cancelled");
  // At our warehouse ranks after Picked up, but goods the customer brought in were never picked up.
  else if (c.status === "AT_HUB") cancel = no("At our warehouse — it can no longer be cancelled");
  else if (pickedUp) cancel = no("Picked up — it can no longer be cancelled");
  else if (!c.permissions.canCancel) cancel = no("At our warehouse — it can no longer be cancelled");

  let approveMargin = yes;
  if (!c.belowFloor) approveMargin = no("The margin is above the floor; nothing to approve");
  else if (c.marginApproved) approveMargin = no("Already approved");
  else if (c.permissions.ownMargin) approveMargin = no(OWN_MARGIN_TEXT);
  else if (!c.permissions.canApproveMargin) approveMargin = no("Only a manager can approve a margin below the floor");

  return {
    edit: cancelled ? no("The consignment is cancelled") : c.status === "READY_TO_BILL" ? no("Ready to bill — the job is in Billing") : yes,
    editLimited: pickedUp,
    planTrip: ifLive(no(LTL_PLANNING_TEXT)),
    printOrder: ifLive(no(LTL_ORDER_TEXT)),
    sendOrder: ifLive(no(LTL_ORDER_TEXT)),
    recordConfirmation: ifLive(no(LTL_ORDER_TEXT)),
    pickedUp: ifLive(pickedUpState),
    delivered: ifLive(delivered),
    podReceived: ifLive(podReceived),
    cancel,
    approveMargin,
    voidStamp: c.permissions.canVoidStamp && !cancelled,
    voidConfirmation: c.permissions.canVoidConfirmation && !cancelled,
  };
}

/** The next step of a consignment, as the one primary button of its page. */
export function nextStep(c: Pick<ConsignmentDetail, "status"> & Partial<Pick<ConsignmentDetail, "scope">>): "planTrip" | "sendOrder" | "recordConfirmation" | "pickedUp" | "delivered" | "podReceived" | null {
  if (c.scope === "LTL") {
    if (c.status === "ORDERED") return "pickedUp";
    if (c.status === "ON_LINEHAUL" || c.status === "OUT_FOR_DELIVERY") return "delivered";
    if (c.status === "DELIVERED") return "podReceived";
    return null;
  }
  switch (c.status) {
    case "BOOKED":
      return "planTrip";
    case "PLANNED":
      return "sendOrder";
    case "ORDERED":
      return "recordConfirmation";
    case "CONFIRMED":
      return "pickedUp";
    case "PICKED_UP":
      return "delivered";
    case "DELIVERED":
      return "podReceived";
    default:
      return null;
  }
}

const STAMP_WINDOW_DAYS = 7;

/** Why a stamp time cannot be used (null = now is fine): not in the future, at most 7 days back, not before the booking (its minute). */
export function stampTimeProblem(at: string | null, bookedAt: string, now: Date = new Date()): string | null {
  if (at == null) return null;
  const t = Date.parse(at);
  if (Number.isNaN(t)) return "Not a valid time";
  if (t > now.getTime() + 60_000) return "The time cannot be in the future";
  if (t < now.getTime() - STAMP_WINDOW_DAYS * 86_400_000) return `At most ${STAMP_WINDOW_DAYS} days back`;
  if (t < Math.floor(Date.parse(bookedAt) / 60_000) * 60_000) return `Not before it was booked (${businessDateTime(bookedAt)})`;
  return null;
}

/** "Picked up 15.10.2026 14:05 · Jana Nováková" for a stamp tag. */
export const stampText = (kind: StampKind, stamp: { at: string; by: string }) => `${STAMP_LABELS[kind]} ${businessDateTime(stamp.at)}${stamp.by ? ` · ${stamp.by}` : ""}`;

/** A route in one line: "110 00 Praha → 602 00 Brno". */
export function routeText(c: Pick<ConsignmentListItem, "pickupPostcode" | "pickupCity" | "deliveryPostcode" | "deliveryCity">, formatPsc: (psc: string) => string): string {
  const end = (psc: string, city: string) => [psc ? formatPsc(psc) : "", city].filter(Boolean).join(" ") || "—";
  return `${end(c.pickupPostcode, c.pickupCity)} → ${end(c.deliveryPostcode, c.deliveryCity)}`;
}

/** The consignment page of a ref's id. */

/** The Needs-attention reasons that are not one of the consignment's notices (those are listed on their own, each with Clear). */
export const reasonsBesideNotices = (c: Pick<ConsignmentDetail, "needsAttention" | "notices">): string[] => {
  const notices = new Set(c.notices.map((n) => n.text));
  return c.needsAttention.filter((r) => !notices.has(r));
};

/**
 * What the Consignments list says when it shows none: a search with no hits is not an empty
 * worklist. `search` is the term the server searched for.
 */
export const consignmentsEmptyText = (q: { filtered: boolean; search: string }): string => {
  if (q.search) return "No consignment matches this search.";
  if (q.filtered) return "No consignments match this filter.";
  return "No consignments yet. Create one from a job, a quote or as a new domestic order.";
};
