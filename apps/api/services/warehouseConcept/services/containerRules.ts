// One container, many positions (houses): pure rules shared by the container service, the gate
// job and the reports. No imports from the services (no import cycle).
//
//   import container (direction "Unloading", stripping): gate-in → stripping → each house ticked
//     received (the receipt of that výdej position) or marked short / not arrived → gate-out.
//   export container (direction "Loading", stuffing): planned from inbound (příjem) positions in
//     the warehouse → gate-in (empty at the dock) → houses stuffed → closed with the seal →
//     gate-out, which is when every stuffed position leaves the warehouse.

export type ContainerKind = "import" | "export";

/** Usable volume (cbm) and typical payload (kg) per equipment type, for fill and capacity checks. */
export const CONTAINER_CAPACITY: Record<string, { cbm: number; kg: number }> = {
  "20' DV": { cbm: 31, kg: 28_200 },
  "40' DV": { cbm: 66, kg: 26_700 },
  "40' HC": { cbm: 76, kg: 26_500 },
  "45' HC": { cbm: 84, kg: 27_600 },
  "20' OT": { cbm: 31, kg: 28_000 },
  "40' FR": { cbm: 0, kg: 40_000 },
  // Reefers, the 40' open top and the 20' flat rack (user council W20), as the web's containerPlan.ts.
  // A flat rack has no volume (0 cbm): no cbm fill % is made of it, here and in the lane fill rates.
  "20' RF": { cbm: 28, kg: 27_400 },
  "40' RF HC": { cbm: 67, kg: 29_000 },
  "40' OT": { cbm: 65, kg: 26_600 },
  "20' FR": { cbm: 0, kg: 31_000 },
};

/** Usable volume per equipment type (the Reports fill rates read this). */
export const EQUIPMENT_CAPACITY_CBM: Record<string, number> = Object.fromEntries(Object.entries(CONTAINER_CAPACITY).map(([k, v]) => [k, v.cbm]));

/** "Unloading" is an import container (stripped), "Loading" an export one (stuffed). */
export const containerKind = (direction: string): ContainerKind => (direction === "Loading" ? "export" : "import");

/** Export containers take inbound (příjem) cargo; import containers hold outbound (výdej) cargo. */
export const directionFits = (containerDirection: string, visit: string) =>
  containerKind(containerDirection) === "export" ? visit !== "výdej" : visit === "výdej";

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

/** The count a tally stands for, to set two counts of one house side by side: what was counted, else all of it (Received) or none. */
export const tallyCount = (outcome: string, pieces: number | null | undefined, expected: number): number => pieces ?? (outcome === "received" ? expected : 0);

/**
 * A second tally of a house already tallied says something else (Owl Council 2, T7: one phone said
 * Received, the other Short, and the record kept one - that is the shortage dispute): the outcome
 * or the count differs.
 */
export const secondCountDiffers = (first: { outcome: string; pieces: number | null }, second: { outcome: string; pieces: number | null }, expected: number): boolean =>
  first.outcome !== second.outcome || tallyCount(first.outcome, first.pieces, expected) !== tallyCount(second.outcome, second.pieces, expected);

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
  fillCbmPct: number | null;
  fillKgPct: number | null;
  overCapacity: boolean;
}

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

/** Pieces / kg / cbm of the houses against the capacity of the equipment type. */
export function containerTotals(equipment: string, houses: CargoFigures[]): ContainerTotals {
  const pieces = houses.reduce((a, h) => a + (h.colli || 0), 0);
  const kg = round(houses.reduce((a, h) => a + (h.weightKg || 0), 0));
  const cbm = round(houses.reduce((a, h) => a + (h.measureCbm || 0), 0), 3);
  const cap = CONTAINER_CAPACITY[equipment];
  const fillCbmPct = cap && cap.cbm > 0 ? Math.round((cbm / cap.cbm) * 100) : null;
  const fillKgPct = cap && cap.kg > 0 ? Math.round((kg / cap.kg) * 100) : null;
  return {
    pieces,
    kg,
    cbm,
    capacityCbm: cap ? cap.cbm : null,
    capacityKg: cap ? cap.kg : null,
    fillCbmPct,
    fillKgPct,
    overCapacity: (fillCbmPct ?? 0) > 100 || (fillKgPct ?? 0) > 100,
  };
}
