// How full a Co-Loading sailing's box is (Council Outlay 12): the cargo of its linked
// shipments against what its container type takes, by volume and by weight. Pure: the service reads
// the sailing and its shipments, this works the figures out.
//
// A shipment's figures are boxFigures: its cargo dimension lines, a figure they lack from its typed
// totals, and one it has in neither from its container rows. A cancelled shipment stays listed and is not
// counted. A shipment without a weight or a volume counts as zero and is named, and so is one with a
// cargo line lacking it and no typed total (its other lines count): a total with gaps says so. Over
// the limit is a state to show, never an error.

import { countedAs } from "./coLoadingAgentMeasure";
import { sinceLinked } from "./coLoadingCargoChange";
import { loadNoteOf } from "./coLoadingAgentRecord";
import { restOf, type RestLink } from "./coLoadingRest";
import { aboard, loadStateOf } from "./coLoadingLoadState";
import { containerCapacity, type ContainerCapacity } from "../../../lib/containerCapacity";
import type { BoxFill, BoxMeter, BoxMeterState, BoxUtilization, BoxUtilizationRow, BoxWaitingBooking, ContainerFill, MeasuredFigures } from "../interfaces/interfaces";
import { cargoNum } from "../../../lib/cargoVolume";
import { cargoTotals, NOT_STACKABLE } from "./cargoProjection";
import { chargeKindOf, dimensionFiguresFilled, dimensionFiguresPartial } from "./remeasureNotice";

/** A meter turns "nearly full" from this share of its limit (decision D9: as Warehouse and Trucking). */
export const NEARLY_FULL_PCT = 90;

// The wordings before "Not stackable / Not overstowable"; rows written then may still carry one (as lib/coLoadingPlanCargo reads the old "Stackable").
export const NOT_STACKABLE_WORDS = [NOT_STACKABLE, "Not stackable", "Non-stackable", "Non-overstowable"];

/** A linked shipment as the box's fill reads it. */
export interface BoxShipment {
  id: string;
  jobNumber: string;
  customer: string;
  status: string;
  /** The shipment is cancelled (its status says so): listed, not counted. */
  cancelled: boolean;
  /** Why it is an odd one in this box (lib/coLoadingSailing oddInBox): "Air Freight", "Full Load"; null when it belongs. */
  odd: string | null;
  /** Whether it has the export MRN it needs (lib/coLoadingCustoms exportMrnOf); left out where none is wanted. */
  exportMrn?: "given" | "missing";
  dangerous: string;
  outOfGauge: string;
  temperatureControlled: string;
  /** Why it was linked after the sailing was closed for cargo; "" or left out for one linked while it was open. */
  linkedNote?: string;
  /** What it counted in the box on the day it was linked, as stored (kg, cbm); null or left out when not remembered. */
  linkedWeightKg?: string | null;
  linkedVolumeCbm?: string | null;
  /** Where it stands in the box, as marked by hand (lib/coLoadingLoadState); left out reads as "booked". */
  loadState?: string | null;
  /** Why it was left behind, and how many of its colli were loaded when not all were (lib/coLoadingAgentRecord). */
  shortReason?: string;
  shortNote?: string;
  loadedColli?: number | null;
  /** Where the colli that were not loaded went (lib/coLoadingRest). */
  rest?: Omit<RestLink, "loadState" | "loadedColli">;
  /** Whether it was dangerous goods on the day it was linked; null or left out when not remembered. */
  dangerousAtLink?: boolean | null;
  pcs: string | null;
  totalWeightTons: string | null;
  totalVolumeCbm: string | null;
  cargoDimensions: { pieces: string; lengthCm: string; widthCm: string; heightCm: string; weightPerPcKg: string; volumePerPcM3: string | null; stackable: string; adrUn?: string | null; adrClass?: string | null; adrPackingGroup?: string | null; adrLimitedQuantity?: boolean; packageType?: string }[];
  /** The shipment's own rows of the containers it is in, its Master Job's among them: each says what of this shipment is in it. */
  containers?: { packages: string; grossWeight: string; volume: string }[];
  freightMode?: string;
  /** What the handling agent measured and we accepted: it counts in the box by it (lib/coLoadingAgentMeasure). Null or left out: by what is declared. */
  accepted?: MeasuredFigures | null;
}

/** What a shipment counts in its box: what was measured and accepted, else its own figures. */
export const countedFigures = (s: Parameters<typeof boxFigures>[0] & Pick<BoxShipment, "accepted">) => countedAs(boxFigures(s), s.accepted);

/**
 * What a shipment counts in its box, the one rule of every box figure (owner's decision, 29 Dec 2026, CO31-1525): its own
 * cargo first - its cargo dimension lines, a figure they lack from its typed totals - and a figure it has in neither from its
 * container rows together, added up as a Master Job taken off leaves them on the shipment (lib/masterJobSync keptCargo): the
 * box says the same before and after. Never both, so nothing counts twice. `partial`: the figures a part of the cargo lacks,
 * a container row without one included. An air shipment's container rows say nothing of its cargo (18 Nov 2026).
 */
export function boxFigures(s: Pick<BoxShipment, "pcs" | "totalWeightTons" | "totalVolumeCbm" | "cargoDimensions" | "containers" | "freightMode">): { colli: number; weightKg: number; volumeCbm: number; partial: { weight: boolean; volume: boolean } } {
  const own = { pcs: s.pcs, totalWeightTons: s.totalWeightTons, totalVolumeCbm: s.totalVolumeCbm, cargoDimensions: s.cargoDimensions };
  const figures = dimensionFiguresFilled(own);
  const partial = dimensionFiguresPartial(own);
  const containers = chargeKindOf(s.freightMode, "") === "air" ? [] : (s.containers ?? []);
  const theirs = cargoTotals(containers.map((c) => ({ ...c, teu: "", type: "", packageType: "" })), [], []);
  const lacks = (key: "grossWeight" | "volume") => containers.some((c) => !(cargoNum(c[key]) > 0));
  return {
    colli: figures.colli || theirs.pcs,
    weightKg: figures.weightKg || theirs.grossWeight,
    volumeCbm: figures.volumeCbm || theirs.volume,
    partial: {
      weight: figures.weightKg > 0 ? partial.weight : lacks("grossWeight"),
      volume: figures.volumeCbm > 0 ? partial.volume : lacks("volume"),
    },
  };
}

/**
 * The dangerous goods a shipment's cargo lines name, each once: "UN 1263 · class 3", or one of the
 * two alone where a line gives only that. Empty when no line names any.
 */
export function adrOf(lines: readonly { adrUn?: string | null; adrClass?: string | null }[]): string[] {
  const named = lines.map((l) => [l.adrUn?.trim() ? `UN ${l.adrUn.trim()}` : "", l.adrClass?.trim() ? `class ${l.adrClass.trim()}` : ""].filter(Boolean).join(" · ")).filter(Boolean);
  return [...new Set(named)];
}

const filled = (v: string | null | undefined) => !!v?.trim();
type DangerousLine = Pick<BoxShipment["cargoDimensions"][number], "adrUn" | "adrClass" | "adrPackingGroup" | "adrLimitedQuantity">;

/** A cargo line that names its dangerous goods in full: the UN number and the class. */
export const goodsNamed = (l: DangerousLine): boolean => filled(l.adrUn) && filled(l.adrClass);
/** A line that says it is dangerous goods, and lacks the UN number or the class. */
export const goodsHalfNamed = (l: DangerousLine): boolean => !goodsNamed(l) && (filled(l.adrUn) || filled(l.adrClass) || !!l.adrPackingGroup || l.adrLimitedQuantity === true);

/** Dangerous goods nobody named (Council Outlay 19, C4): no line gives the UN number and the class, or one that says it is dangerous lacks either. */
const unnamedGoods = (lines: readonly DangerousLine[]): boolean => !lines.some(goodsNamed) || lines.some(goodsHalfNamed);

/** The dangerous-goods classes among these marks ("UN 1263 · class 3" → "3"), each once, in order. */
export const adrClassesOf = (adr: readonly string[]): string[] => [...new Set(adr.flatMap((a) => /class (\S+)/.exec(a)?.[1] ?? []))].sort();

/** The rest of a shipment loaded in part, as its row has it. */
const restField = (s: BoxShipment, colli: number) => {
  const rest = restOf({ ...s.rest, loadState: s.loadState, loadedColli: s.loadedColli }, colli);
  return rest ? { rest } : {};
};

/**
 * What cargo nothing may stand on takes of the box beyond its own volume, in cbm (Council Outlay 19, W8): the room above
 * each such piece up to the roof, `insideHeightCm`. 0 for a line without its length, width, height or pieces: not known.
 */
export function roomAbove(lines: readonly Pick<BoxShipment["cargoDimensions"][number], "pieces" | "lengthCm" | "widthCm" | "heightCm" | "stackable">[], insideHeightCm: number): number {
  return lines
    .filter((l) => NOT_STACKABLE_WORDS.includes(l.stackable))
    .reduce((sum, l) => {
      const [pieces, length, width, height] = [l.pieces, l.lengthCm, l.widthCm, l.heightCm].map(cargoNum) as [number, number, number, number];
      return pieces > 0 && length > 0 && width > 0 && height > 0 ? sum + (pieces * length * width * Math.max(0, insideHeightCm - height)) / 1_000_000 : sum;
    }, 0);
}

const round = (n: number, decimals: number) => Math.round(n * 10 ** decimals) / 10 ** decimals;
const yes = (v: string) => v.trim().toLowerCase() === "yes";

/**
 * A share of a limit as a whole percentage that never claims more than is true: 99.6% is 99, not
 * 100, and anything over the limit is at least 101 (rounded to the nearest from there).
 */
export function wholePct(used: number, limit: number): number {
  if (!(limit > 0)) return 0;
  const pct = (used / limit) * 100;
  return pct > 100 ? Math.max(101, Math.round(pct)) : Math.floor(pct + 1e-9);
}

/** One meter: what is used of a limit, and of the most the box can ever take. */
export function meterOf(used: number, limit: number, max: number, decimals: number): BoxMeter {
  const pct = wholePct(used, limit);
  let state: BoxMeterState = "room";
  if (used > max) state = "beyond";
  else if (used > limit) state = "over";
  else if (pct >= NEARLY_FULL_PCT) state = "nearly_full";
  return { used: round(used, decimals), limit, max, pct, free: round(limit - used, decimals), state };
}

/** A density no cargo has: most often kilograms typed where tonnes were asked, or the other way round. */
const oddDensity = (weightKg: number, volumeCbm: number) => weightKg > 0 && volumeCbm > 0 && (weightKg / volumeCbm > 3000 || weightKg / volumeCbm < 20);

/** What a company and a service add to a box's own capacity. */
export interface BoxPlanning {
  /** The share of the inside volume planned with, in whole percent: what `capacity.planningCbm` was worked out with. */
  planningPct: number;
  /** The service's lower cargo weight for the inland leg, in kg per container; null for none. */
  inlandWeightKg: number | null;
  /** How many containers the sailing has: `capacity` is already theirs together (lib/containerCapacity capacityOf). */
  containers: number;
  /** The share and the inland weight are those the sailing left with, not today's. */
  asItLeft?: boolean;
}

/** Dangerous cargo by the shipment's own tick, or by a line that names a UN number or a class, whatever the tick says. */
const isDangerous = (s: Pick<BoxShipment, "dangerous" | "cargoDimensions">): boolean => yes(s.dangerous) || adrOf(s.cargoDimensions).length > 0;
/** Dangerous goods with no UN number and class on their lines. */
export const dangerousNotNamed = (s: Pick<BoxShipment, "dangerous" | "cargoDimensions">): boolean => isDangerous(s) && unnamedGoods(s.cargoDimensions);

/** Whether a row is dangerous cargo in the box or meant for it (owner's decision, 29 Dec 2026). */
export const dangerousAboard = (r: Pick<BoxUtilizationRow, "counted" | "dangerous" | "loadState">): boolean => r.dangerous && aboard(r);

/** How many shipments in the box are dangerous goods with no UN number and class: what holds its closing. */
export const dangerousUnnamedIn = (rows: readonly Pick<BoxUtilizationRow, "counted" | "dangerous" | "loadState" | "dangerousUnnamed">[]): number => rows.filter((r) => dangerousAboard(r) && r.dangerousUnnamed === true).length;

/** One container of a Master Job: who is in it, and - of a shipment in several - the part that is in this one (services/containerParts). */
export interface ContainerLineOfBox {
  containerNumber: string;
  type: string;
  shipmentIds: readonly string[];
  parts: readonly { shipmentId: string; weightKg: number; volumeCbm: number }[];
}

/**
 * Each container's own meters (Council Outlay 19, W5), by the limits one container has: two containers together may be
 * within their limits while one of them is over. Null while the Master Job has fewer than two containers, or names nobody of
 * this box in any. A shipment in several is counted in each by its part; with no part given it is named, not counted.
 */
export function containerFills(lines: readonly ContainerLineOfBox[], rows: readonly BoxUtilizationRow[], sailingType: string, planning: Pick<BoxPlanning, "planningPct" | "inlandWeightKg">): BoxUtilization["perContainer"] | null {
  const inBox = rows.filter(aboard);
  const named = new Map<string, number>();
  for (const l of lines) for (const id of new Set(l.shipmentIds)) named.set(id, (named.get(id) ?? 0) + 1);
  if (lines.length < 2 || !inBox.some((r) => named.has(r.shipmentId))) return null;
  const containers = lines.map((l): ContainerFill => {
    const containerType = l.type.trim() || sailingType;
    const capacity = containerCapacity(containerType, planning.planningPct / 100);
    const own = inBox.filter((r) => l.shipmentIds.includes(r.shipmentId));
    const partUnknown: string[] = [];
    let [weightKg, volumeCbm] = [0, 0];
    for (const r of own) {
      const part = named.get(r.shipmentId)! > 1 ? l.parts.find((p) => p.shipmentId === r.shipmentId) : r;
      if (!part || !(part.weightKg > 0) || !(part.volumeCbm > 0)) {
        // One in this container alone with a figure missing is named by the sailing's own warning.
        if (part !== r) partUnknown.push(r.jobNumber);
      }
      weightKg += part?.weightKg ?? 0;
      volumeCbm += part?.volumeCbm ?? 0;
    }
    const weightLimit = capacity ? Math.min(capacity.standardKg, planning.inlandWeightKg ?? Infinity) : null;
    return {
      containerNumber: l.containerNumber.trim(),
      containerType,
      volume: capacity && capacity.planningCbm !== null && capacity.insideCbm !== null ? meterOf(round(volumeCbm, 3), capacity.planningCbm, capacity.insideCbm, 3) : null,
      weight: capacity && weightLimit !== null ? meterOf(round(weightKg, 1), weightLimit, capacity.maxKg, 1) : null,
      shipments: own.length,
      partUnknown,
    };
  });
  return { containers, notPlaced: inBox.filter((r) => !named.has(r.shipmentId)).map((r) => r.jobNumber).sort() };
}

/** How many of these containers are over a limit of their own. */
export const containersOver = (containers: readonly Pick<ContainerFill, "volume" | "weight">[]): number =>
  containers.filter((c) => [c.volume, c.weight].some((m) => m?.state === "over" || m?.state === "beyond")).length;

/**
 * The fill of a box. `capacity` is null for a container type the capacity table does not have. An
 * inland weight below the box's own limit becomes the limit of the weight meter: the box is full
 * when the road or rail leg is. `waiting`: handling agents' bookings not accepted yet; they take their room in the
 * meters, and are told apart from the shipments everywhere else.
 */
export function boxUtilization(containerType: string, capacity: ContainerCapacity | null, shipments: readonly BoxShipment[], planning: BoxPlanning, waiting: readonly BoxWaitingBooking[] = []): BoxUtilization {
  // The inland weight is a container's: together the containers carry that many times it.
  const inlandAll = planning.inlandWeightKg === null ? null : planning.inlandWeightKg * planning.containers;
  const inlandKg = capacity && inlandAll !== null && inlandAll < capacity.standardKg ? inlandAll : null;
  const volumeLimit = capacity?.planningCbm ?? null;
  const weightLimit = capacity ? (inlandKg ?? capacity.standardKg) : null;

  const rows: BoxUtilizationRow[] = shipments.map((s) => {
    const { partial, ...declared } = boxFigures(s);
    const figures = countedAs(declared, s.accepted);
    const counted = !s.cancelled;
    const weightKg = round(figures.weightKg, 1);
    const volumeCbm = round(figures.volumeCbm, 3);
    const tooBig = capacity !== null && (weightKg > capacity.maxKg || (capacity.insideCbm !== null && volumeCbm > capacity.insideCbm));
    const dangerous = isDangerous(s);
    // As the master job's manifest names them (lib/cargoProjection houseCargo).
    const packages = [...new Set(s.cargoDimensions.map((d) => (d.packageType ?? "").trim()).filter(Boolean))].join(", ");
    return {
      shipmentId: s.id,
      jobNumber: s.jobNumber,
      customer: s.customer,
      status: s.status,
      counted,
      colli: figures.colli,
      weightKg,
      volumeCbm,
      freightTons: round(Math.max(weightKg / 1000, volumeCbm), 3),
      weightMissing: !(weightKg > 0) || (partial.weight && s.accepted?.weightKg == null),
      volumeMissing: !(volumeCbm > 0) || (partial.volume && s.accepted?.volumeCbm == null),
      weightSharePct: weightLimit ? round((weightKg / weightLimit) * 100, 1) : null,
      volumeSharePct: volumeLimit ? round((volumeCbm / volumeLimit) * 100, 1) : null,
      notStackable: s.cargoDimensions.some((d) => NOT_STACKABLE_WORDS.includes(d.stackable)),
      dangerous,
      // Dangerous now, and it was not on the day it was linked (Owl Council 2, C10): whoever closes the box must know.
      dangerousSinceLinked: dangerous && s.dangerousAtLink === false,
      adr: adrOf(s.cargoDimensions),
      ...(dangerousNotNamed(s) ? { dangerousUnnamed: true as const } : {}),
      ...(s.exportMrn ? { exportMrn: s.exportMrn } : {}),
      outOfGauge: yes(s.outOfGauge),
      temperatureControlled: yes(s.temperatureControlled),
      odd: s.odd,
      implausible: tooBig || oddDensity(weightKg, volumeCbm),
      lateReason: (s.linkedNote ?? "").trim(),
      loadState: loadStateOf(s.loadState),
      loadNote: loadNoteOf(s, declared.colli),
      ...restField(s, declared.colli),
      sinceLinked: sinceLinked({ weightKg: round(declared.weightKg, 1), volumeCbm: round(declared.volumeCbm, 3) }, { weightKg: s.linkedWeightKg == null ? null : Number(s.linkedWeightKg), volumeCbm: s.linkedVolumeCbm == null ? null : Number(s.linkedVolumeCbm) }),
      ...(s.accepted ? { declared: { colli: declared.colli, weightKg: round(declared.weightKg, 1), volumeCbm: round(declared.volumeCbm, 3), weightMissing: !(declared.weightKg > 0) || partial.weight, volumeMissing: !(declared.volumeCbm > 0) || partial.volume } } : {}),
      ...(packages ? { packages } : {}),
    };
  });

  const counted = rows.filter((r) => r.counted);
  const inBox = rows.filter(aboard);
  const sum = (pick: (r: BoxUtilizationRow) => number) => inBox.reduce((total, r) => total + pick(r), 0);
  const weightKg = round(sum((r) => r.weightKg), 1);
  const volumeCbm = round(sum((r) => r.volumeCbm), 3);

  const waitingKg = round(waiting.reduce((n, b) => n + b.weightKg, 0), 1);
  const waitingCbm = round(waiting.reduce((n, b) => n + b.volumeCbm, 0), 3);
  const meter = (loaded: number, booked: number, limit: number, max: number, decimals: number): BoxMeter => ({ ...meterOf(round(loaded + booked, decimals), limit, max, decimals), ...(booked > 0 ? { waiting: booked } : {}) });
  const volumeMeter = capacity && capacity.planningCbm !== null && capacity.insideCbm !== null ? meter(volumeCbm, waitingCbm, capacity.planningCbm, capacity.insideCbm, 3) : null;
  const inside = capacity?.insideHeightCm ?? null;
  const aboardIds = new Set(inBox.map((r) => r.shipmentId));
  const above = volumeMeter && inside !== null ? shipments.filter((s) => aboardIds.has(s.id)).reduce((sum, s) => sum + roomAbove(s.cargoDimensions, inside), 0) : 0;
  const volume = volumeMeter && above > 0 ? { ...volumeMeter, nonStackable: { cbm: round(volumeMeter.used + above, 3), pct: wholePct(volumeMeter.used + above, volumeMeter.limit) } } : volumeMeter;
  const weight = capacity && weightLimit !== null ? meter(weightKg, waitingKg, weightLimit, capacity.maxKg, 1) : null;
  const fuller = volume && weight ? (volume.pct > weight.pct ? "volume" : "weight") : volume ? "volume" : weight ? "weight" : null;
  const fullPct = fuller === "volume" ? volume!.pct : fuller === "weight" ? weight!.pct : null;

  // Biggest share of the box first: the candidates to leave behind when it is over.
  const share = (r: BoxUtilizationRow) => Math.max(r.weightSharePct ?? 0, r.volumeSharePct ?? 0, 0);
  rows.sort((a, b) => Number(b.counted) - Number(a.counted) || Number(aboard(b)) - Number(aboard(a)) || share(b) - share(a) || b.volumeCbm - a.volumeCbm || a.jobNumber.localeCompare(b.jobNumber));

  return {
    containerType,
    capacity: capacity ? { ...capacity, inlandKg, planningPct: planning.planningPct, containers: planning.containers, ...(planning.asItLeft ? { asItLeft: true } : {}) } : null,
    volume,
    weight,
    fullPct,
    // With nothing loaded neither limit is the nearer one.
    limitedBy: inBox.length + waiting.length > 0 && fullPct !== null && fullPct > 0 ? fuller : null,
    totals: {
      shipments: inBox.length,
      colli: sum((r) => r.colli),
      weightKg,
      volumeCbm,
      freightTons: round(sum((r) => r.freightTons), 3),
    },
    missing: {
      weight: inBox.filter((r) => r.weightMissing).length,
      volume: inBox.filter((r) => r.volumeMissing).length,
    },
    notCounted: rows.length - counted.length,
    shortShipped: counted.length - inBox.length,
    rows,
    ...(waiting.length > 0 ? { waiting: [...waiting] } : {}),
  };
}

/** The rows by what is declared only: for money and what changed on a shipment, which never follow what the agent measured (owner's answer, 31 Dec 2026). */
export const declaredRows = (box: Pick<BoxUtilization, "rows">): BoxUtilizationRow[] =>
  box.rows.map((r) => (r.declared ? { ...r, ...r.declared, freightTons: round(Math.max(r.declared.weightKg / 1000, r.declared.volumeCbm), 3) } : r));

/** A box's fill in short, for a list of sailings. */
export function boxFillOf(box: BoxUtilization): BoxFill {
  const short = (meter: BoxMeter | null) => (meter ? { pct: meter.pct, state: meter.state } : null);
  return {
    volume: short(box.volume),
    weight: short(box.weight),
    fullPct: box.fullPct,
    shipments: box.totals.shipments,
    missing: box.rows.filter((r) => aboard(r) && (r.weightMissing || r.volumeMissing)).length,
    ...(box.waiting ? { waiting: box.waiting.length } : {}),
  };
}
