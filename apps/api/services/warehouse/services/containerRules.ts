// One container, many positions (houses): pure rules shared by the container service, the gate
// job and the reports. No imports from the services (no import cycle).
//
//   import container (direction "Unloading", stripping): gate-in → stripping → each house ticked
//     received (the receipt of that výdej position) or marked short / not arrived → gate-out.
//   export container (direction "Loading", stuffing): planned from inbound (příjem) positions in
//     the warehouse → gate-in (empty at the dock) → houses stuffed → closed with the seal →
//     gate-out, which is when every stuffed position leaves the warehouse.

import { containerCapacity, PLANNING_VOLUME_SHARE } from "../../../lib/containerCapacity";
import { containerType } from "../../../lib/containerTares";
import { isDomestic } from "./direction";

export type ContainerKind = "import" | "export";

// One capacity table (Owl Council 2, M11 / T9): the warehouse had figures and type names of its own -
// a 40' HC was full at 76 cbm in the stuffing plan and at 64.9 cbm (85 % of 76.4) in Co-Loading. The
// figures are now the app's one table (lib/containerCapacity), planned to the same share of the
// inside volume as Co-Loading plans to (the company's Co-Loading setting, 85 % unless changed).

/** The container types a warehouse container is made with today: the app's dictionary names. */
export const EQUIPMENT_TYPES = ["20' DC", "40' DC", "40' HC", "45' HQ", "20' RF", "40' HRF", "20' OT", "40' OT", "20' FR", "40' FR"] as const;

/** What the warehouse called its types before, as the dictionary names them (containers made before keep their name). */
const EQUIPMENT_ALIAS: Record<string, string> = { "20' DV": "20' DC", "40' DV": "40' DC", "45' HC": "45' HQ", "40' RF HC": "40' HRF" };

/** An equipment type as the app's dictionary names it: "40' DV" is the "40' DC". */
export const equipmentType = (equipment: string | null | undefined): string => {
  const key = containerType(equipment);
  return Object.hasOwn(EQUIPMENT_ALIAS, key) ? EQUIPMENT_ALIAS[key]! : key;
};

export interface EquipmentCapacity {
  /** The volume a box is planned to: the inside volume × the planning share; null for a type with no volume (a flat rack, a type not measured). */
  cbm: number | null;
  /** The inside volume; null as above. */
  insideCbm: number | null;
  /** The cargo weight any box of the type takes. */
  kg: number;
}

/** What a container of this equipment takes, from the app's one table; null for a type the table does not have. */
export function equipmentCapacity(equipment: string | null | undefined, planningShare = PLANNING_VOLUME_SHARE): EquipmentCapacity | null {
  const cap = containerCapacity(equipmentType(equipment), planningShare);
  return cap ? { cbm: cap.planningCbm, insideCbm: cap.insideCbm, kg: cap.standardKg } : null;
}

/** The planning volume of an equipment type (the Reports fill rates read this); 0 when it has none. */
export const equipmentCapacityCbm = (equipment: string | null | undefined, planningShare = PLANNING_VOLUME_SHARE): number => equipmentCapacity(equipment, planningShare)?.cbm ?? 0;

/** "Unloading" is an import container (stripped), "Loading" an export one (stuffed). */
export const containerKind = (direction: string): ContainerKind => (direction === "Loading" ? "export" : "import");

/** Export containers take inbound (příjem) cargo; import containers hold outbound (výdej) cargo. */
export const directionFits = (containerDirection: string, visit: string) =>
  containerKind(containerDirection) === "export" ? visit !== "výdej" : visit === "výdej";

/**
 * Whether an inbound position is received in the warehouse, so it may be stuffed into an export
 * container: its WH receipt, or for Domestic cargo (no draft receipt or receipt) its gate-in (WC-1284).
 */
export const receivedForStuffing = (m: { expReceipt: Date | string | null; gateIn: Date | string | null; handling: string | null }) =>
  !!m.expReceipt || (isDomestic(m.handling) && !!m.gateIn);

export const TALLY_OUTCOMES = ["received", "short", "not_arrived"] as const;
export type TallyResult = (typeof TALLY_OUTCOMES)[number];

export const TALLY_LABEL: Record<TallyResult, string> = { received: "Received", short: "Short", not_arrived: "Not arrived" };

/**
 * The tally received the house: ticked Received, or Short with the colli that came counted (Owl
 * Council 2, W2: a house marked Short was not received at all - the 8 of 10 colli on the floor had
 * no stock line, no storage and could not be released). Not arrived is none of it.
 */
export const tallyReceives = (outcome: string, pieces: number | null | undefined): boolean => outcome === "received" || (outcome === "short" && (pieces ?? 0) > 0);

/** Why a house cannot be marked Short with this count, or null: Short is part of it - counted, more than none, fewer than expected. */
export function shortCountRefusal(pieces: number | null, expected: number): string | null {
  if (pieces === null) return "Short means part of the house came — enter the colli counted (none came: Not arrived)";
  if (pieces === 0) return "0 colli counted is not Short — mark the house Not arrived";
  if (expected > 0 && pieces >= expected) return `${pieces} of ${expected} colli counted is not short — tick the house Received`;
  return null;
}

/**
 * Why a house cannot be ticked Received with this count, or null (Test Council S3-05: only the screens asked for
 * the count - an older phone build, a tally queued before the deploy or a direct call ticked a house Received
 * with 8 of 10 colli and no Short exception, with no count at all, or with none). Received is the whole house,
 * counted: fewer is Short, none is Not arrived. More than expected is taken (an Over exception is offered).
 */
export function receivedCountRefusal(pieces: number | null, expected: number): string | null {
  if (pieces === null) return "Enter the colli counted first — a house is ticked Received with its count";
  if (pieces === 0) return "0 colli counted is not Received — mark the house Not arrived";
  if (expected > 0 && pieces < expected) return `${pieces} of ${expected} colli counted is short — use Short (the house is received with what came)`;
  return null;
}

/** The count a tally stands for, to set two counts of one house side by side: what was counted, else all of it (Received) or none. */
export const tallyCount = (outcome: string, pieces: number | null | undefined, expected: number): number => pieces ?? (outcome === "received" ? expected : 0);

/**
 * A second tally of a house already tallied says something else (Owl Council 2, T7: one phone said
 * Received, the other Short, and the record kept one - that is the shortage dispute): the outcome
 * or the count differs.
 */
export const secondCountDiffers = (first: { outcome: string; pieces: number | null }, second: { outcome: string; pieces: number | null }, expected: number): boolean =>
  first.outcome !== second.outcome || tallyCount(first.outcome, first.pieces, expected) !== tallyCount(second.outcome, second.pieces, expected);

/**
 * The exception a second, different count of a house opens, or null (Test Council S3-06: every difference was
 * filed as a new "Short" - on top of the first tally's own Short for the same colli, and also when the second
 * count was the higher one):
 *   - fewer than the first count: Short, for the colli the second counter did not find;
 *   - more than the first count and more than the expected colli: Over, for what is above the expected;
 *   - more than the first count but within the expected: none - the colli in question are the ones the first
 *     tally's own Short exception already holds the cargo for. Both counts stay in the history either way.
 */
export function secondCountException(
  first: { outcome: string; pieces: number | null },
  second: { outcome: string; pieces: number | null },
  expected: number,
): { type: "Short" | "Over"; pieces: number } | null {
  const a = tallyCount(first.outcome, first.pieces, expected);
  const b = tallyCount(second.outcome, second.pieces, expected);
  if (b < a) return { type: "Short", pieces: a - b };
  const over = b - Math.max(a, expected);
  return over > 0 ? { type: "Over", pieces: over } : null;
}

/**
 * The exception a tally opened by itself (its Short for the missing colli), among the open ones of the house:
 * found at this container's tally, Short, and made at the moment of the tick. A voided tally takes back that
 * one only (Test Council S3-07: the void also lifted a Damaged hold recorded at the tally, and a second count's
 * dispute - holds nobody had decided). A tally with no time kept (older rows) takes back its Shorts.
 */
export const openedByTally = (
  e: { type: string; source: string; container: string; createdAt: Date },
  tally: { container: string; tickedAt: Date | null },
): boolean => e.source === "tally" && e.container === tally.container && e.type === "Short" && (!tally.tickedAt || e.createdAt.getTime() === tally.tickedAt.getTime());

export type ContainerStatus = "Expected" | "Arrived" | "Stripping" | "Stripped" | "Planning" | "Stuffing" | "Closed" | "Gone out";

export interface ContainerStamps {
  direction: string;
  gateInAt: Date | null;
  strippingStartedAt: Date | null;
  closedAt: Date | null;
  gateOutAt: Date | null;
}

export interface LinkState {
  stuffedAt: Date | null;
  tallyOutcome: string;
  tickedAt: Date | null;
  addedBy: string;
}

/** Houses linked by migration 0017 (the old one-position containers) keep the manual received date. */
export const LEGACY_LINK = "migration";

/**
 * The houses of an import container that are tallied at the stripping: not the old one-position
 * links of migration 0017 (those keep the manual received date and are never tallied; a house
 * taken out and added again is tallied).
 */
export const tallyLinks = <L extends Pick<LinkState, "addedBy">>(links: L[]) => links.filter((l) => l.addedBy !== LEGACY_LINK);

/** Every tallied house of an import container is accounted for (ticked received, short or not arrived). */
export const strippingComplete = (links: LinkState[]) => {
  const tallied = tallyLinks(links);
  return tallied.length > 0 && tallied.every((l) => !!l.tallyOutcome);
};

/** When the last house was accounted for; null while some are open. */
export function strippingCompletedAt(links: LinkState[]): Date | null {
  if (!strippingComplete(links)) return null;
  return tallyLinks(links).reduce<Date | null>((a, l) => (l.tickedAt && (!a || l.tickedAt > a) ? l.tickedAt : a), null);
}

/** The container's status, derived from its stamps and houses (never stored). */
export function containerStatus(c: ContainerStamps, links: LinkState[]): ContainerStatus {
  if (c.gateOutAt) return "Gone out";
  if (containerKind(c.direction) === "export") {
    if (c.closedAt) return "Closed";
    if (links.some((l) => l.stuffedAt)) return "Stuffing";
    return "Planning";
  }
  if (!c.gateInAt) return "Expected";
  if (strippingComplete(links)) return "Stripped";
  if (c.strippingStartedAt || links.some((l) => l.tallyOutcome)) return "Stripping";
  return "Arrived";
}

export interface CargoFigures {
  colli: number;
  weightKg: number;
  measureCbm: number;
}

export interface ContainerTotals {
  pieces: number;
  kg: number;
  cbm: number;
  capacityCbm: number | null;
  capacityKg: number | null;
  /** Percent of the capacity used by volume and by weight; null without a known capacity. */
  /** The inside volume of the type; null without one. */
  insideCbm: number | null;
  /** The share of the inside volume planned to, in percent. */
  planningPct: number;
  fillCbmPct: number | null;
  fillKgPct: number | null;
  overCapacity: boolean;
}

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

/** Pieces / kg / cbm of the houses against the capacity of the equipment type. */
export function containerTotals(equipment: string, houses: CargoFigures[], planningShare = PLANNING_VOLUME_SHARE): ContainerTotals {
  const pieces = houses.reduce((a, h) => a + (h.colli || 0), 0);
  const kg = round(houses.reduce((a, h) => a + (h.weightKg || 0), 0));
  const cbm = round(houses.reduce((a, h) => a + (h.measureCbm || 0), 0), 3);
  const cap = equipmentCapacity(equipment, planningShare);
  const fillCbmPct = cap?.cbm ? Math.round((cbm / cap.cbm) * 100) : null;
  const fillKgPct = cap && cap.kg > 0 ? Math.round((kg / cap.kg) * 100) : null;
  return {
    pieces,
    kg,
    cbm,
    capacityCbm: cap ? cap.cbm : null,
    insideCbm: cap ? cap.insideCbm : null,
    planningPct: Math.round(planningShare * 100),
    capacityKg: cap ? cap.kg : null,
    fillCbmPct,
    fillKgPct,
    overCapacity: (fillCbmPct ?? 0) > 100 || (fillKgPct ?? 0) > 100,
  };
}
