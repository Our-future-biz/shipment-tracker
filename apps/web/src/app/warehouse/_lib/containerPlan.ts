import type { interfaces } from "@/lib/api/client";
import type { Tone } from "../gate-log/_lib/gate";
import { normalizeContainerNumber } from "@/lib/container";
import { directionKnown } from "./containerSeam";
import { formatNumber } from "@/lib/number";

// One container, many positions (houses): what the container screens work out on the phone or
// desk before the server answers — which positions may be added, in what order they are offered,
// and the totals against the container's capacity. The server checks the same rules again
// (apps/api/services/warehouse/services/containerRules.ts). Pure (tested in containerPlan.test.ts).

type Movement = interfaces.GateMovementItem;
type Container = interfaces.WarehouseContainerItem;

// The capacity of a container is the server's (Owl Council 2, M11: the warehouse had a capacity table
// of its own here, with other figures and type names than Co-Loading's). Each container item carries
// what its type takes - the app's one table, planned to the company's Co-Loading share - so nothing
// is kept on the web to drift.

/**
 * The equipment a new container may be: the app's dictionary names, dry first, then reefer, open
 * top, flat rack (the server's containerRules EQUIPMENT_TYPES). Containers made before keep the
 * name they were made with ("40' DV"); the server reads them as the type they are.
 */
export const EQUIPMENT_TYPES = ["20' DC", "40' DC", "40' HC", "45' HQ", "20' RF", "40' HRF", "20' OT", "40' OT", "20' FR", "40' FR"];

/**
 * The common dry boxes at the default planning share (85 %), for the help texts only: the planning
 * volume and the cargo weight any box of the type takes. containerPlan.test.ts holds them to the
 * server's table (apps/api/lib/containerCapacity.ts).
 */
export const DRY_BOX_CAPACITY: readonly { type: string; planningCbm: number; kg: number }[] = [
  { type: "20' DC", planningCbm: 28.1, kg: 26_200 },
  { type: "40' DC", planningCbm: 57.4, kg: 26_500 },
  { type: "40' HC", planningCbm: 64.9, kg: 26_200 },
  { type: "45' HQ", planningCbm: 73.1, kg: 27_700 },
];

/** How the planning volume is worked out. */
export const PLANNING_VOLUME_TEXT = "planning volume: inside volume × the planning share set in Co-Loading Settings (85 % unless changed)";

/** "20' DC 28.1 · 40' DC 57.4 · … cbm", or with the weights "20' DC 28.1 cbm / 26,200 kg, …". */
export const dryBoxCapacityText = (withKg = false): string =>
  withKg
    ? DRY_BOX_CAPACITY.map((b) => `${b.type} ${b.planningCbm} cbm / ${b.kg.toLocaleString("en-US")} kg`).join(", ")
    : `${DRY_BOX_CAPACITY.map((b) => `${b.type} ${b.planningCbm}`).join(" · ")} cbm`;

export type ContainerKind = "import" | "export";

/** "Unloading" is an import container (stripped), "Loading" an export one (stuffed). */
export const containerKind = (direction: string): ContainerKind => (direction === "Loading" ? "export" : "import");

export const KIND_LABEL: Record<ContainerKind, string> = { import: "Import · stripping", export: "Export · stuffing" };

export const CONTAINER_STATUSES = ["Expected", "Arrived", "Stripping", "Stripped", "Planning", "Stuffing", "Closed", "Gone out"] as const;

export const CONTAINER_STATUS_TONE: Record<string, Tone> = {
  Expected: "",
  Arrived: "a",
  Stripping: "b",
  Stripped: "g",
  Planning: "",
  Stuffing: "b",
  Closed: "i",
  "Gone out": "g",
};

/** Conditions a house is tallied in (free text on the server; these are the quick choices). */
export const TALLY_CONDITIONS = ["Good", "Damaged packaging", "Damaged cargo", "Wet", "Re-packed"];

export const TALLY_LABEL: Record<string, string> = { received: "Received", short: "Short", not_arrived: "Not arrived" };

/**
 * The tally received the house: ticked Received, or Short with the colli that came counted (Owl
 * Council 2, W2 - its Short exception holds the cargo, not a missing receipt). The server's
 * tallyReceives (containerRules.ts).
 */
export const tallyReceives = (outcome: string | null | undefined, pieces: number | null | undefined): boolean => outcome === "received" || (outcome === "short" && (pieces ?? 0) > 0);

/** Why a house cannot be marked Short with this count ("" when it can): the server's shortCountRefusal. */
export function shortCountProblem(pieces: number | null, expected: number): string {
  if (pieces === null) return "Enter the colli counted — Short is received with what came (none came: Not arrived)";
  if (pieces === 0) return "0 colli counted is not Short — mark the house Not arrived";
  if (expected > 0 && pieces >= expected) return `${pieces} of ${expected} colli counted is not short — tick the house Received`;
  return "";
}
export const TALLY_TONE: Record<string, Tone> = { received: "g", short: "a", not_arrived: "r" };

type Figures = { pieces: number; kg: number; cbm: number };

export type PlanTotals = Figures & {
  capacityCbm: number | null;
  capacityKg: number | null;
  fillCbmPct: number | null;
  fillKgPct: number | null;
  overCapacity: boolean;
};

const round = (n: number, d: number) => Math.round(n * 10 ** d) / 10 ** d;

/** What the container takes, as its item says it (totals.capacityCbm / capacityKg); null = not known for its type. */
export type PlanCapacity = { capacityCbm: number | null; capacityKg: number | null };

/** Pieces / kg / cbm of these houses against what the container takes. */
export function planTotals(capacity: PlanCapacity, houses: Figures[]): PlanTotals {
  const pieces = houses.reduce((a, h) => a + (h.pieces || 0), 0);
  const kg = round(houses.reduce((a, h) => a + (h.kg || 0), 0), 2);
  const cbm = round(houses.reduce((a, h) => a + (h.cbm || 0), 0), 3);
  const fillCbmPct = capacity.capacityCbm ? Math.round((cbm / capacity.capacityCbm) * 100) : null;
  const fillKgPct = capacity.capacityKg ? Math.round((kg / capacity.capacityKg) * 100) : null;
  return {
    pieces,
    kg,
    cbm,
    capacityCbm: capacity.capacityCbm,
    capacityKg: capacity.capacityKg,
    fillCbmPct,
    fillKgPct,
    overCapacity: (fillCbmPct ?? 0) > 100 || (fillKgPct ?? 0) > 100,
  };
}

/**
 * A box past what it is planned to take, in words (Test Council S5-08). The volume a box is planned
 * to is a share of its inside volume (85 %): past that share more cargo still fits, and "Over the
 * capacity" in red made stuffers stop early - or learn to ignore the red. So:
 * - "over": past the weight, or past the inside volume - red;
 * - "planned": past the planned fill only - amber, with what still fits.
 * null when it is within the plan. `inside`: the inside volume and the planning share of the box's type.
 */
export function overFill(t: Pick<PlanTotals, "cbm" | "kg" | "capacityCbm" | "capacityKg" | "overCapacity">, inside: { insideCbm?: number | null; planningPct?: number | null }, equipment = ""): { level: "over" | "planned"; text: string } | null {
  if (!t.overCapacity) return null;
  const pastKg = !!t.capacityKg && t.kg > t.capacityKg;
  const insideCbm = inside.insideCbm ?? null;
  if (pastKg || insideCbm == null || t.cbm > insideCbm) return { level: "over", text: `Over the capacity of a ${equipment || "container of this type"} — check before stuffing.` };
  const left = round(insideCbm - t.cbm, 1);
  const share = inside.planningPct ? `${inside.planningPct} % of ${insideCbm.toLocaleString("en-US", { maximumFractionDigits: 1 })} cbm` : "the planning share";
  return { level: "planned", text: `Over the planned fill (${share}) — ${left.toLocaleString("en-US", { maximumFractionDigits: 1 })} cbm still fit inside.` };
}

/**
 * What holds the close of an export box (Test Council S5-05): its stuffed houses that are no longer on
 * the box's sailing or its Master Job's line, and the shipments that line has that are not stuffed here.
 * The server names them (closeIssues); before it did: of the sailing issues, those the gate-out is held by
 * too (a house only planned is named on the page, and holds nothing).
 */
export const closeIssuesOf = (c: Pick<Container, "gateOutIssues"> & { sailingIssues?: string[]; closeIssues?: string[] }): string[] =>
  c.closeIssues ?? (c.sailingIssues ?? []).filter((i) => c.gateOutIssues.includes(i));

/**
 * The vessel, voyage, booking and Master B/L a container shows (Test Council S5-10): for a box made from a
 * Master Job, as the Master Job holds them now - with whether that is another vessel, booking or Master B/L
 * than the box was made with; otherwise, and while the Master Job cannot be read, the box's own.
 */
export function liveSailingFacts(
  c: Pick<Container, "vessel" | "voyage" | "bookingNumber" | "mblNumber"> & { fromMasterJob?: { now?: { vessel: string; voyage: string; bookingNumber: string; masterBolNumber?: string } | null } | null },
): {
  vessel: string;
  voyage: string;
  bookingNumber: string;
  mblNumber: string;
  changed: { vessel: boolean; booking: boolean; mbl: boolean };
} {
  const now = c.fromMasterJob?.now;
  if (!now) return { vessel: c.vessel, voyage: c.voyage, bookingNumber: c.bookingNumber, mblNumber: c.mblNumber, changed: { vessel: false, booking: false, mbl: false } };
  const same = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase();
  const mblNumber = now.masterBolNumber ?? c.mblNumber;
  return {
    vessel: now.vessel,
    voyage: now.voyage,
    bookingNumber: now.bookingNumber,
    mblNumber,
    changed: { vessel: !same(now.vessel, c.vessel) || !same(now.voyage, c.voyage), booking: !same(now.bookingNumber, c.bookingNumber), mbl: !same(mblNumber, c.mblNumber) },
  };
}

/** A value the container was made with that its Master Job has otherwise by now: what each of them says. */
export interface MasterJobChange {
  key: "dischargePort" | "carrier" | "direction";
  label: string;
  masterJob: string;
  here: string;
}

/**
 * Where the Port of Discharge, the carrier or the direction of a container made from a Master Job is not what the Master
 * Job says now (owner's decision, 30 Dec 2026): it keeps its own until somebody corrects it here, so it is only said.
 * Nothing for a value the Master Job does not have, for a box that has gone out, or while the Master Job cannot be read.
 */
export function masterJobChanges(
  c: Pick<Container, "carrier" | "dischargePort" | "direction" | "gateOutAt"> & { fromMasterJob?: { now?: { pod?: string; shippingLine?: string; tradeDirection?: string } | null } | null },
): MasterJobChange[] {
  const now = c.fromMasterJob?.now;
  if (!now || c.gateOutAt) return [];
  const trade = (now.tradeDirection ?? "").trim();
  const texts = [
    { key: "dischargePort", label: "Port of Discharge", masterJob: (now.pod ?? "").trim(), here: c.dischargePort.trim() },
    { key: "carrier", label: "Carrier", masterJob: (now.shippingLine ?? "").trim(), here: c.carrier.trim() },
  ] as const;
  const changed: MasterJobChange[] = texts.filter((t) => t.masterJob && t.masterJob.toUpperCase() !== t.here.toUpperCase());
  const kind = containerKind(c.direction);
  if (directionKnown(trade) && (/export/i.test(trade) ? "export" : "import") !== kind) changed.push({ key: "direction", label: "Trade Direction", masterJob: trade, here: KIND_LABEL[kind] });
  return changed;
}

/** The changes in one line: "Port of Discharge HAMBURG (here ROTTERDAM), Carrier MSC (here none)". */
export const masterJobChangesText = (changes: readonly MasterJobChange[]): string => changes.map((ch) => `${ch.label} ${ch.masterJob} (here ${ch.here || "none"})`).join(", ");

/** The houses a container is said to hold: a cancelled shipment's is not counted, unless its cargo is in it (stuffed) or came out of it (tallied) - as the server's totals. */
export const countedHouses = <H extends { cancelled?: boolean; stuffedAt: string | null; tallyOutcome: string; tallyPieces: number | null }>(houses: readonly H[]): H[] =>
  houses.filter((h) => !h.cancelled || !!h.stuffedAt || tallyReceives(h.tallyOutcome, h.tallyPieces));

/** The fill bar's tooltip: volume and weight against the capacity, the capacity in cbm to one decimal as the tile shows it (64.9, not 65). */
export function fillTip(t: Pick<PlanTotals, "cbm" | "kg" | "capacityCbm" | "capacityKg" | "fillCbmPct" | "fillKgPct" | "overCapacity">): string {
  const nf = (v: number, d = 0) => formatNumber(v, d, "—");
  return [
    t.capacityCbm ? `Volume ${nf(t.cbm, 2)} of ${nf(t.capacityCbm, 1)} cbm (${t.fillCbmPct ?? 0} %)` : "",
    t.capacityKg ? `Weight ${nf(t.kg)} of ${nf(t.capacityKg)} kg (${t.fillKgPct ?? 0} %)` : "",
    t.overCapacity ? "Over capacity" : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The fuller of volume and weight (what the fill bar shows); null without a known capacity. */
export const fillPct = (t: Pick<PlanTotals, "fillCbmPct" | "fillKgPct">) =>
  t.fillCbmPct == null && t.fillKgPct == null ? null : Math.max(t.fillCbmPct ?? 0, t.fillKgPct ?? 0);

/** Colour of the fill bar: red over capacity, amber from 90 %, otherwise indigo. */
export const fillTone = (pct: number | null) => (pct == null ? "bg-slate-200" : pct > 100 ? "bg-red-500" : pct >= 90 ? "bg-amber-500" : "bg-indigo-500");

const onHold = (m: Pick<Movement, "openExceptions" | "overridden">) => m.openExceptions > 0 && !m.overridden;

/**
 * Why a position cannot be added to this container (the same rules as the server), or null when
 * it can. Export: inbound positions received in the warehouse, not left, not on hold. Import:
 * outbound positions not received yet. A position is in at most one container.
 */
export function addBlocked(
  m: Pick<Movement, "visit" | "handling" | "gateIn" | "expReceipt" | "impRelease" | "leftAt" | "receivedAt" | "archivedAt" | "openExceptions" | "overridden" | "container">,
  direction: string,
  containerId?: string,
): string | null {
  if (m.archivedAt) return "Archived";
  if (m.container) return m.container.id === containerId ? "Already in this container" : `In container ${m.container.number}`;
  if (containerKind(direction) === "export") {
    if (m.visit === "výdej") return "Outbound cargo — an export container is stuffed with inbound cargo";
    // Domestic cargo has no receipt: its gate-in is the receipt (WC-1284).
    if (!m.expReceipt && !(m.handling === "Domestic" && m.gateIn)) return "Not received in the warehouse yet";
    if (m.leftAt || m.impRelease) return "Already left the warehouse";
    if (onHold(m)) return "On hold — an open exception";
    return null;
  }
  if (m.visit !== "výdej") return "Inbound cargo — an import container holds outbound cargo";
  if (m.receivedAt || m.impRelease) return "Already received";
  return null;
}

/** The positions the picker offers, in order: POD, then ETD, then the warehouse ref. */
export function planCandidates<M extends Parameters<typeof addBlocked>[0] & Pick<Movement, "pod" | "etd" | "positionRef" | "gateRef">>(
  movements: M[],
  direction: string,
  containerId?: string,
): M[] {
  return movements
    .filter((m) => addBlocked(m, direction, containerId) === null)
    .sort(
      (a, b) =>
        (a.pod || "~").localeCompare(b.pod || "~") ||
        (a.etd || "9999").localeCompare(b.etd || "9999") ||
        (a.positionRef || a.gateRef).localeCompare(b.positionRef || b.gateRef),
    );
}

// ---- which positions belong in the box by their papers (Owl Council 2, L8) ---------------------
// Houses were picked one by one, by customer name, though each position already carries the
// container number and the Master B/L its shipment is booked under. A position whose container
// number or Master B/L is the container's is offered first and ticked when the picker opens.

const sameNumber = (a: string | null | undefined, b: string | null | undefined) => {
  const [x, y] = [normalizeContainerNumber(a), normalizeContainerNumber(b)];
  return x !== "" && x === y;
};

/** The container as the house match reads it: its number, Master B/L, and the houses its Master Job puts on it - and on its other boxes. `now` is null while the Master Job could not be read. */
type MatchBox = {
  number?: string | null;
  mblNumber?: string | null;
  fromMasterJob?: { line: { shipmentIds: string[] } | null; otherLineShipmentIds?: string[]; now?: object | null; cancelledShipmentIds?: string[] } | null;
};
type MatchHouse = { shipmentId?: string | null; containerNumber?: string | null; mblNumber?: string | null; releaseGates?: { g: string }[] };

/** The line of a job cancelled in Shipments, set by the server only (api services/warehouse/services/cancelledJob.ts). Here, as steps.ts reads this file and not the other way. */
export const CANCELLED_GATE = "Job not cancelled";

/** The position's shipment is cancelled in Shipments, as its record or the container's Master Job says it. */
export const candidateCancelled = (c: MatchBox, m: MatchHouse): boolean =>
  !!m.releaseGates?.some((x) => x.g === CANCELLED_GATE) || (!!m.shipmentId && !!c.fromMasterJob?.cancelledShipmentIds?.includes(m.shipmentId));

/**
 * The ref of the first house picked in the New container form when that position's shipment is cancelled, else null:
 * the form asks before it is linked, as the stuffing plan and the stripping tally do. A box made there has no Master
 * Job, so only the position's own record can say it.
 */
export function cancelledFirstHouse(movements: readonly ({ id: string; positionRef: string; gateRef: string } & MatchHouse)[], movementId: string | null | undefined): string | null {
  const m = movementId ? movements.find((x) => x.id === movementId) : undefined;
  return m && candidateCancelled({}, m) ? m.positionRef || m.gateRef : null;
}

/**
 * The ticked positions still offered, in the list's order. The ticks are kept while the picker is closed and opened
 * again; one whose position has left the list since (put in another box, received) is neither counted nor sent: the
 * server would refuse the whole batch for it.
 */
export const offeredPicks = <M extends { id: string }>(picked: readonly string[], candidates: readonly M[]): M[] => candidates.filter((m) => picked.includes(m.id));

/**
 * Why a position belongs in this container by its papers, or null when it does not.
 * - Its shipment is on the container's Master Job line (Owl Council 2, L7), or its own container
 *   number is the container's.
 * - Test Council S5-07 (one Master B/L over two boxes: box 2's houses were ticked into box 1): a
 *   house on another line of the box's Master Job is never this box's, and neither is a position whose
 *   own container number names another box. The Master B/L alone counts only for a box made by hand,
 *   and only for a position with no container number - and such a match is offered, not ticked
 *   (matchedFirst).
 * - A shipment that carries the container's number but is not on its Master Job's line was taken off it, or never
 *   put on it: said so ("offMasterJob") and not ticked. While the Master Job cannot be read, the number counts.
 */
export function houseMatch(c: MatchBox, m: MatchHouse): "masterJob" | "container" | "offMasterJob" | "mbl" | null {
  if (m.shipmentId && c.fromMasterJob?.line?.shipmentIds.includes(m.shipmentId)) return "masterJob";
  if (m.shipmentId && c.fromMasterJob?.otherLineShipmentIds?.includes(m.shipmentId)) return null;
  if (sameNumber(c.number, m.containerNumber)) return m.shipmentId && (c.fromMasterJob?.line || c.fromMasterJob?.now) ? "offMasterJob" : "container";
  if (c.fromMasterJob || normalizeContainerNumber(m.containerNumber) !== "") return null;
  return sameNumber(c.mblNumber, m.mblNumber) ? "mbl" : null;
}

export const HOUSE_MATCH_LABEL = { masterJob: "On the master job", container: "Same container number", offMasterJob: "Same container number, not on the master job", mbl: "Same Master B/L" } as const;

/** The badge's colour: green for one that belongs in the container, amber for one to look at first. */
export const HOUSE_MATCH_TONE: Record<keyof typeof HOUSE_MATCH_LABEL, Tone> = { masterJob: "g", container: "g", offMasterJob: "a", mbl: "a" };

/**
 * The candidates with those that belong in the container first (the order otherwise kept), and the
 * ids of those ticked when the picker opens: a match by the Master B/L alone is listed first with its
 * badge but left unticked (S5-07) - the Master B/L may cover more than one box - and so is one that is
 * not on the Master Job, and a cancelled shipment's.
 */
export function matchedFirst<M extends { id: string } & MatchHouse>(c: MatchBox, candidates: M[]): { rows: M[]; matching: string[] } {
  const hit = candidates.filter((m) => houseMatch(c, m) !== null);
  const ids = new Set(hit.map((m) => m.id));
  const ticked = hit.filter((m) => ["masterJob", "container"].includes(houseMatch(c, m)!) && !candidateCancelled(c, m));
  return { rows: [...hit, ...candidates.filter((m) => !ids.has(m.id))], matching: ticked.map((m) => m.id) };
}

/**
 * What is ticked once the list of matching positions is `matching` now: those that match since the last time
 * (`seen`) are ticked too, the others stay as the person left them. Null when nothing new matches.
 */
export function tickNewMatches(picked: readonly string[], seen: readonly string[], matching: readonly string[]): { picked: string[]; seen: string[] } | null {
  const fresh = matching.filter((id) => !seen.includes(id));
  if (!fresh.length) return null;
  return { picked: [...picked, ...fresh.filter((id) => !picked.includes(id))], seen: [...seen, ...fresh] };
}

/** Whether the positions to pick from are not known yet: that none is found among them (`none`) is then no "nothing to add". */
export const positionsUnknown = (read: { unread: string | null; isFetching: boolean }, none: boolean): boolean => none && (read.unread !== null || read.isFetching);

/** How the matching positions stand in the list ("" for none): said as ticked only those that are - one taken out of the plan or unticked is not. */
export function matchingText(matching: readonly string[], picked: readonly string[]): string {
  if (!matching.length) return "";
  const ticked = matching.filter((id) => picked.includes(id)).length;
  const first = `${matching.length} on the master job's line or booked under this container number come${matching.length === 1 ? "s" : ""} first`;
  if (ticked === matching.length) return `${first} and ${ticked === 1 ? "is" : "are"} ticked.`;
  return ticked ? `${first}; ${ticked} of them ${ticked === 1 ? "is" : "are"} ticked.` : `${first}, not ticked.`;
}

/** "1 day on the yard" */
export const yardDays = (days: number): string => `${days} day${days === 1 ? "" : "s"} on the yard`;

/** What names a position in the picker beside its warehouse ref: job number and House B/L, when it has them. */
export const housePapers = (m: { jobNumber?: string | null; hblNumber?: string | null }): string =>
  [m.jobNumber?.trim(), m.hblNumber?.trim() ? `HBL ${m.hblNumber.trim()}` : ""].filter(Boolean).join(" · ");

/** Houses linked from the old one-position register (migration 0017): not tallied, they keep the typed received date. */
export const LEGACY_HOUSE = "migration";

type House = Container["positions"][number];

/**
 * Why this house is not tallied at the stripping (the server refuses it too), or null when it is:
 * an old register link, or inbound cargo in an import container.
 */
export function tallyExempt(h: Pick<House, "addedBy" | "visit">, direction: string): string | null {
  if (containerKind(direction) === "export") return null;
  if (h.visit !== "výdej") return "Inbound cargo — it is received with the WH receipt, not at the stripping tally";
  if (h.addedBy === LEGACY_HOUSE) return "From the old container register — it keeps its typed received date; take it out and add it again to tally it";
  return null;
}

/** The houses of an import container that are tallied (not the old register links). */
export const tallyHouses = (c: Pick<Container, "positions" | "direction">) => c.positions.filter((h) => h.addedBy !== LEGACY_HOUSE);

/** The houses that are open at the tally (not ticked received nor marked short / not arrived). */
export const openHouses = (c: Pick<Container, "positions" | "direction">) => tallyHouses(c).filter((h) => !h.tallyOutcome);

/** Import: every tallied house accounted for. */
export const strippingComplete = (c: Pick<Container, "positions" | "direction">) => tallyHouses(c).length > 0 && openHouses(c).length === 0;

/** The house list with one house moved up (-1) or down (+1); ids of the houses' positions, in order. */
export function moveHouse(order: string[], movementId: string, by: -1 | 1): string[] {
  const i = order.indexOf(movementId);
  const j = i + by;
  if (i < 0 || j < 0 || j >= order.length) return order;
  const next = [...order];
  [next[i], next[j]] = [next[j]!, next[i]!];
  return next;
}

/** The house list with one house dropped before another (drag and drop). */
export function dropHouse(order: string[], dragged: string, before: string): string[] {
  if (dragged === before || !order.includes(dragged) || !order.includes(before)) return order;
  const rest = order.filter((id) => id !== dragged);
  rest.splice(rest.indexOf(before), 0, dragged);
  return rest;
}

/** The next container stamp, in strict order; null when it has gone out. */
export function nextContainerStamp(c: Pick<Container, "direction" | "gateInAt" | "strippingStartedAt" | "closedAt" | "gateOutAt">): interfaces.ContainerStampKind | null {
  if (c.gateOutAt) return null;
  if (!c.gateInAt) return "gateIn";
  if (containerKind(c.direction) === "export") return c.closedAt ? "gateOut" : "close";
  return c.strippingStartedAt ? "gateOut" : "strippingStart";
}

export const CONTAINER_STAMP_LABEL: Record<interfaces.ContainerStampKind, string> = {
  gateIn: "Container gate-in",
  strippingStart: "Start stripping",
  close: "Close (seal)",
  gateOut: "Container gate-out",
};

/** Container stamps the phone may record offline and send later (the close and the gate-out need the server). */
export const QUEUEABLE_CONTAINER_STAMPS: readonly interfaces.ContainerStampKind[] = ["gateIn", "strippingStart"];

/** What an import box waits for before it is stripped - the stamp and the first tally tick alike (Owl Council 2, C7). */
export const CUSTOMS_BEFORE_STRIPPING = "Record the customs step first: who let us unload, and the seal as it arrived";

/**
 * Why the stripping tally of an import box takes no count or tick now (the server checks again), or null:
 * before its gate-in, after its gate-out, and - until a tick or the stamp has started the stripping - while
 * the customs step is not recorded. The first tick starts the stripping, so it waits for customs as the
 * stamp does (the server's stripStartRefusal; review of system-26: the tally offered it, and a tick queued
 * offline made the box look stripped).
 */
export function tallyBlocked(c: Pick<Container, "gateInAt" | "gateOutAt" | "strippingStartedAt"> & { customs?: Pick<Container["customs"], "unload"> }): string | null {
  if (!c.gateInAt) return "Stamp the container gate-in first — houses are tallied when the container is stripped";
  if (c.gateOutAt) return "The container has gone out";
  if (!c.strippingStartedAt && !c.customs?.unload) return CUSTOMS_BEFORE_STRIPPING;
  return null;
}

/** Why a container stamp cannot be taken now (the server checks again), or null. */
export function containerStampBlocked(
  c: Pick<Container, "direction" | "gateInAt" | "strippingStartedAt" | "closedAt" | "gateOutAt" | "positions"> & { customs?: Pick<Container["customs"], "unload"> },
  kind: interfaces.ContainerStampKind,
): string | null {
  const exp = containerKind(c.direction) === "export";
  switch (kind) {
    case "gateIn":
      return c.gateInAt ? "Already stamped" : null;
    case "strippingStart":
      if (exp) return "Only an import container is stripped";
      if (!c.gateInAt) return "Stamp the container gate-in first";
      if (c.strippingStartedAt) return "Already started";
      // An import box is stripped once customs let us unload it (Owl Council 2, C7).
      return c.customs?.unload ? null : CUSTOMS_BEFORE_STRIPPING;
    case "close":
      if (!exp) return "Only an export container is closed after stuffing";
      if (!c.gateInAt) return "Stamp the container gate-in first";
      if (c.closedAt) return "Already closed";
      return c.positions.some((h) => h.stuffedAt) ? null : "Nothing is stuffed yet — mark the stuffed houses first";
    case "gateOut": {
      if (c.gateOutAt) return "Already stamped";
      if (!c.gateInAt) return "Stamp the container gate-in first";
      if (exp) return c.closedAt ? null : "Close the stuffing with the seal first";
      const open = openHouses(c).length;
      if (open) return `Stripping is not complete — ${open} house${open === 1 ? "" : "s"} not accounted for`;
      if (!c.strippingStartedAt && !c.positions.some((h) => h.addedBy === LEGACY_HOUSE)) return "Start the stripping first (and add the houses the container brings)";
      return null;
    }
  }
}

/** What a container stamp writes to the shipments of its houses, for the confirmation text. */
export function containerStampWrites(c: Pick<Container, "direction" | "positions" | "plate">, kind: interfaces.ContainerStampKind, plate = ""): string {
  if (kind === "gateOut" && containerKind(c.direction) === "export") {
    const n = c.positions.filter((h) => h.stuffedAt).length;
    const stays = c.positions.length - n;
    return `${n} stuffed house${n === 1 ? "" : "s"} leave${n === 1 ? "s" : ""} the warehouse: the storage clock stops and each linked shipment gets the warehouse released date${plate || c.plate ? ` and the truck plate ${plate || c.plate}` : ""}.${stays ? ` ${stays} planned house${stays === 1 ? "" : "s"} not stuffed stay${stays === 1 ? "s" : ""} in the warehouse.` : ""}`;
  }
  if (kind === "close") return "The stuffing is finished: no house can be stuffed or taken out after this.";
  return "Nothing is written to the shipments.";
}
