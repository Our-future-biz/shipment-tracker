import type { interfaces } from "@/lib/api/client";
import { CANCELLED_STATUS } from "@/lib/enums";
import { plannerLimitKg } from "@/lib/plannerLimits";
import { cargoContainers, num } from "@/lib/cargo";
import { roundedFigures, shipmentCargoFigures } from "@/components/warehouse/remeasuredLines";

// The words and figures of a sailing's Box utilization tab (Council Outlay 12). The server works
// the fill out (lib/boxUtilization); here it is only put into words, the same on every screen that
// shows it.

export type BoxUtilization = interfaces.BoxUtilization;
export type BoxMeter = interfaces.BoxMeter;
export type BoxRow = interfaces.BoxUtilizationRow;
export type MeterKind = "volume" | "weight";

const number = (value: number, decimals: number) => value.toLocaleString("en-US", { maximumFractionDigits: decimals });

/** A volume: "52.4 cbm". */
export const cbm = (value: number) => `${number(value, 1)} cbm`;
/** A weight: "24,100 kg". */
export const kg = (value: number) => `${number(value, 0)} kg`;
/** A figure of the shipments table, without its unit: to the kilogram, to a hundredth of a cbm. */
export const tableKg = (value: number) => number(value, 0);
export const tableCbm = (value: number) => number(value, 2);
export const tableFreightTons = (value: number) => number(value, 2);

const amount = (kind: MeterKind, value: number) => (kind === "volume" ? cbm(value) : kg(value));

// The decimals a figure is shown with, and those the box counts it to (server lib/boxUtilization): cbm to three, kg to one.
const SHOWN: Record<MeterKind, number> = { volume: 1, weight: 0 };
const COUNTED: Record<MeterKind, number> = { volume: 3, weight: 1 };

/** What goes over a limit: "1.2 cbm" - and a hair over it with the decimals it takes, "0.015 cbm", never "0 cbm" (CO31-1020). */
export const overBy = (kind: MeterKind, over: number): string => `${number(over, number(over, SHOWN[kind]) === "0" ? COUNTED[kind] : SHOWN[kind])} ${kind === "volume" ? "cbm" : "kg"}`;

/** "52.4 of 64.9 cbm": what is used of the limit; a hair over it says so, "64.915 of 64.9 cbm". */
export const usedOfLimit = (kind: MeterKind, meter: BoxMeter) => {
  const hidden = meter.used > meter.limit && number(meter.used, SHOWN[kind]) === number(meter.limit, SHOWN[kind]);
  return `${number(meter.used, hidden ? COUNTED[kind] : SHOWN[kind])} of ${amount(kind, meter.limit)}`;
};

/** A meter with more cargo in it, counted as the box counts it: cargo exactly up to the limit is not over it by a rounding residue. */
export const usedWith = (kind: MeterKind, meter: BoxMeter, more: number): number => Math.round((meter.used + more) * 10 ** COUNTED[kind]) / 10 ** COUNTED[kind];

/** The colour of a meter's bar and words: indigo with room, amber when nearly full, red when over. */
export const meterTone = (meter: BoxMeter): "indigo" | "amber" | "red" => (meter.state === "room" ? "indigo" : meter.state === "nearly_full" ? "amber" : "red");

/** The share of the bar that is filled, and where the limit's mark stands: the bar runs to the most the box can ever take. */
export const meterBar = (meter: BoxMeter) => ({
  filledPct: Math.min(100, Math.max(0, (meter.used / meter.max) * 100)),
  limitPct: Math.min(100, (meter.limit / meter.max) * 100),
});

/**
 * Where the break-even stands on a meter (managers only): the sailing covers its box costs at
 * `ofLoaded` of what is loaded now, taken with the same mix of cargo. Its place on the bar, and the
 * amount; `onBar` is false when the box cannot take that much.
 */
export function breakEvenMark(kind: MeterKind, meter: BoxMeter, ofLoaded: number | null | undefined): { pct: number; onBar: boolean; words: string } | null {
  // Of the cargo loaded: a waiting booking earns nothing yet.
  const loaded = loadedOf(meter);
  if (ofLoaded == null || !(loaded > 0)) return null;
  const at = loaded * ofLoaded;
  const onBar = at <= meter.max;
  return {
    pct: Math.min(100, (at / meter.max) * 100),
    onBar,
    words: `${onBar ? `Break-even at ${amount(kind, at)}${at <= loaded ? ": reached" : ""}` : `Break-even at ${amount(kind, at)}: more than the box takes`}, with the same mix of cargo`,
  };
}

/** What of a meter is loaded cargo: used less the part of agents' waiting bookings. */
export const loadedOf = (meter: BoxMeter): number => Math.max(0, meter.used - (meter.waiting ?? 0));

/** "2 agent bookings waiting". */
export const waitingWords = (n: number): string => `${n} agent ${n === 1 ? "booking" : "bookings"} waiting`;

/** The part of a meter that is not accepted yet: "of it 5.5 cbm in agent bookings waiting"; "" when none. */
export const waitingPartWords = (kind: MeterKind, meter: BoxMeter): string => (meter.waiting ? `of it ${amount(kind, meter.waiting)} in agent bookings waiting` : "");

/** The volume with cargo nothing may stand on counted to the roof (Council Outlay 19, W8): "81% with non-stackable cargo"; "" without such cargo. A figure to read only. */
export const nonStackableWords = (meter: BoxMeter): string => (meter.nonStackable ? `${meter.nonStackable.pct}% with non-stackable cargo` : "");

/** What a sailing's meters are of when it has several containers (W5): "pooled over 2 containers" until the Master Job says who is in which; "" for one. */
export function pooledWords(box: Pick<BoxUtilization, "capacity" | "perContainer">): string {
  const n = box.capacity?.containers ?? 1;
  return n > 1 ? (box.perContainer ? `all ${n} containers together` : `pooled over ${n} containers`) : "";
}

/** Whether a container is over a limit of its own. */
export const isContainerOver = (c: Pick<interfaces.ContainerFill, "volume" | "weight">): boolean => [c.volume, c.weight].some((m) => m?.state === "over" || m?.state === "beyond");

/** A container's meter in a few words: "room for 12.5 cbm", "over by 1.2 cbm". */
export function containerMeterWords(kind: MeterKind, meter: BoxMeter): string {
  if (meter.state === "over" || meter.state === "beyond") return `over by ${overBy(kind, -meter.free)}${meter.state === "beyond" ? ", more than it takes" : ""}`;
  return meter.free > 0 ? `room for ${amount(kind, meter.free)}` : "full";
}

/** What the containers' own meters do not say: who the Master Job names in none, and whose part in each is not given. "" when nothing. */
export function notInContainersWords(per: NonNullable<BoxUtilization["perContainer"]>): string {
  const parts = [...new Set(per.containers.flatMap((c) => c.partUnknown))].sort();
  return [
    per.notPlaced.length > 0 && `In no container on the Master Job yet: ${per.notPlaced.join(", ")}.`,
    parts.length > 0 && `In several containers with no part given for each, so their figures are not complete: ${parts.join(", ")}.`,
  ]
    .filter(Boolean)
    .join(" ");
}

/** A meter's state in words: how much room is left, or by how much it is over. */
export function meterWords(kind: MeterKind, meter: BoxMeter, capacity: NonNullable<BoxUtilization["capacity"]>): string {
  const over = overBy(kind, Math.abs(meter.free));
  const many = capacity.containers > 1;
  switch (meter.state) {
    case "room":
      return meter.used > 0 ? `Room for ${amount(kind, meter.free)}` : `Empty: room for ${amount(kind, meter.free)}`;
    case "nearly_full":
      return meter.free > 0 ? `Nearly full: room for ${amount(kind, meter.free)}` : "Full";
    case "over":
      if (kind === "volume") return `Over the planning volume by ${over}. ${many ? "The boxes hold" : "The box holds"} ${cbm(meter.max)} inside, so it may still load if the cargo stows well.`;
      if (capacity.inlandKg !== null) return `Over the inland weight by ${over}. ${many ? "The boxes themselves take" : "The box itself takes"} ${kg(capacity.standardKg)}, so the limit is the leg between the port and the hub.`;
      return capacity.heavyTestedKg
        ? `Over the standard limit by ${over}. ${many ? "Heavy-tested boxes take" : "A heavy-tested box takes"} up to ${kg(capacity.heavyTestedKg)}.`
        : `Over the standard limit by ${over}. Up to ${kg(meter.max)} needs the shipping line's confirmation.`;
    case "beyond": {
      // Two figures, each named: over the limit the meter counts by, and over the most the box can ever take (CO31-1823).
      const past = overBy(kind, meter.used - meter.max);
      if (kind === "volume") return `Over the planning volume by ${over}: ${past} more than ${many ? "the boxes hold" : "the box holds"} inside (${cbm(meter.max)}).`;
      return `Over the ${capacity.inlandKg !== null ? "inland weight" : "standard limit"} by ${over}: ${past} more than ${many ? `${capacity.containers} × ${capacity.containerType}` : `a ${capacity.containerType}`} can take (${kg(meter.max)}).`;
    }
  }
}

/** The line under the tab about the service's inland weight, which is a container's: "" while it is not the limit (CO31-1817). */
export function inlandWords(capacity: BoxUtilization["capacity"]): string {
  if (!capacity || capacity.inlandKg === null) return "";
  const whose = capacity.asItLeft ? "The service's inland weight when this sailing left," : "This service's inland weight of";
  const [then, are] = capacity.asItLeft ? [",", "was"] : ["", "is"];
  if (capacity.containers <= 1) return `${whose} ${kg(capacity.inlandKg)}${then} ${are} the weight limit.`;
  return `${whose} ${kg(capacity.inlandKg / capacity.containers)} a container${then} ${are} the weight limit: ${kg(capacity.inlandKg)} for the ${capacity.containers} containers.`;
}

/** What the box is planned to, and since when that is kept: a sailing that has left goes by the share it left with (owner's decision, 29 Dec 2026). "" without a volume. */
export function planningWords(capacity: BoxUtilization["capacity"]): string {
  if (!capacity?.planningCbm) return "";
  return `A box is planned to ${capacity.planningPct}% of its inside volume (${capacity.asItLeft ? "as it was when this sailing left" : "Co-Loading, Settings"}).`;
}

/** What the scale under a meter says: its limit and the most the box can take. */
export function meterScale(kind: MeterKind, capacity: NonNullable<BoxUtilization["capacity"]>): string {
  if (kind === "volume") return `planning ${number(capacity.planningCbm ?? 0, 1)} (${capacity.planningPct}%) · inside ${cbm(capacity.insideCbm ?? 0)}`;
  if (capacity.inlandKg !== null) return `inland ${number(capacity.inlandKg, 0)} · standard ${number(capacity.standardKg, 0)} · at most ${kg(capacity.maxKg)}`;
  return capacity.heavyTestedKg ? `standard ${number(capacity.standardKg, 0)} · heavy tested ${kg(capacity.heavyTestedKg)}` : `standard ${number(capacity.standardKg, 0)} · at most ${kg(capacity.maxKg)}`;
}

/** Why a container type has no volume meter. */
export const noVolumeWords = (containerType: string) =>
  /FR$/.test(containerType) ? "A flat rack has no walls: its volume is not measured." : `No inside sizes are known for a ${containerType} yet: its volume is not measured.`;

/** Whether a row's cargo is in the box or meant to be: counted, and not Short-shipped. Only these fill the box and share its costs (owner's decision, 31 Dec 2026). */
export const isAboard = (r: Pick<BoxRow, "counted" | "loadState">): boolean => r.counted && r.loadState !== "short_shipped";

/** The linked shipments a box's totals leave out: "1 cancelled, 2 Short-shipped, not counted"; "" for none. */
export function leftOutWords(box: Pick<BoxUtilization, "notCounted" | "shortShipped">): string {
  const parts = [box.notCounted > 0 && `${box.notCounted} cancelled`, box.shortShipped > 0 && `${box.shortShipped} Short-shipped`].filter(Boolean);
  return parts.length > 0 ? `${parts.join(", ")}, not counted` : "";
}

/**
 * The warning over the meters when figures are missing: a total with gaps is too low, and says so.
 * null when every shipment in the box has both figures.
 */
export function missingNote(box: BoxUtilization): string | null {
  const { weight, volume } = box.missing;
  const total = box.totals.shipments;
  if (weight === 0 && volume === 0) return null;
  // A figure only some of a shipment's cargo lines have is there in part: "no full weight".
  const partial = { weight: box.rows.some((r) => isAboard(r) && r.weightMissing && r.weightKg > 0), volume: box.rows.some((r) => isAboard(r) && r.volumeMissing && r.volumeCbm > 0) };
  const no = (what: "weight" | "volume") => `no ${partial[what] ? "full " : ""}${what}`;
  const of = (count: number, what: "weight" | "volume") => `${count} of ${total} ${total === 1 ? "shipment" : "shipments"} ${count === 1 ? "has" : "have"} ${no(what)}`;
  if (weight > 0 && volume > 0) return `${of(weight, "weight")} and ${volume} ${volume === 1 ? "has" : "have"} ${no("volume")}: the box is fuller than shown.`;
  return weight > 0 ? `${of(weight, "weight")}: the box is heavier than shown.` : `${of(volume, "volume")}: the box is fuller than shown.`;
}

/**
 * The warning for a 40' flat rack loaded above what the Loading Planner loads one to, though the box takes it by the
 * book (owner's decision, 29 Dec 2026: both limits stay); null when the planner takes the cargo too.
 */
export function plannerLimitNote(box: BoxUtilization): string | null {
  const limit = plannerLimitKg(box.containerType);
  const count = box.capacity?.containers ?? 1;
  if (limit === null || box.totals.weightKg <= limit * count) return null;
  return `${kg(box.totals.weightKg)} is more than the Loading Planner loads on ${count > 1 ? `${count} × ${box.containerType}` : `a ${box.containerType}`} (${kg(limit * count)}): "Plan this box" will not fit it all. The meter counts by the rack's own limit; check with the carrier before you book.`;
}

/**
 * A percentage as a whole one, as the server gives the box's meters (lib/boxUtilization wholePct):
 * never rounded up to 100 - 99.6% is 99, not the whole box - and anything over 100 at least 101.
 */
export const wholePct = (pct: number): number => (pct > 100 ? Math.max(101, Math.round(pct)) : Math.floor(pct + 1e-9));

/** A shipment's share of the box, by the measure it takes more of: "24% of weight". */
export function shareWords(row: BoxRow): string | null {
  const [w, v] = [row.weightSharePct, row.volumeSharePct];
  if (w === null && v === null) return null;
  const byWeight = v === null || (w !== null && w > v);
  const pct = byWeight ? w! : v!;
  if (!(pct > 0)) return null;
  return `${pct < 1 ? "under 1" : wholePct(pct)}% of ${byWeight ? "weight" : "volume"}`;
}

/** What is worth saying about a shipment's row, each as a short label with its tone. */
export function rowNotes(row: Pick<BoxRow, "counted" | "weightMissing" | "volumeMissing" | "notStackable" | "dangerous" | "outOfGauge" | "temperatureControlled"> & Partial<Pick<BoxRow, "implausible" | "odd" | "loadState">>): { text: string; tone: "amber" | "red" | "slate" }[] {
  const notes: { text: string; tone: "amber" | "red" | "slate" }[] = [];
  if (!row.counted) notes.push({ text: "Cancelled: not counted", tone: "slate" });
  // Left behind: not in the totals, so a figure it lacks is missing from nothing.
  const inBox = isAboard(row);
  if (row.counted && !inBox) notes.push({ text: "Short-shipped: not counted", tone: "slate" });
  if (inBox && row.weightMissing && row.volumeMissing) notes.push({ text: "Weight and volume missing", tone: "amber" });
  else if (inBox && row.weightMissing) notes.push({ text: "Weight missing", tone: "amber" });
  else if (inBox && row.volumeMissing) notes.push({ text: "Volume missing", tone: "amber" });
  if (row.implausible) notes.push({ text: "Check the figures", tone: "red" });
  if (row.odd) notes.push({ text: `${row.odd}: not what this box is for`, tone: "amber" });
  if (row.notStackable) notes.push({ text: "Not stackable", tone: "slate" });
  if (row.dangerous) notes.push({ text: "Dangerous goods", tone: "slate" });
  if (row.outOfGauge) notes.push({ text: "Out of gauge", tone: "slate" });
  if (row.temperatureControlled) notes.push({ text: "Temperature controlled", tone: "slate" });
  return notes;
}

/** The dangerous and special cargo of a box (Council Outlay 14, A11): what the stuffing and the co-loader must know of. */
export interface SpecialCargo {
  /** The counted shipments with dangerous cargo, each with the UN numbers and classes its cargo lines name. */
  dangerous: { shipmentId: string; jobNumber: string; customer: string; adr: string[]; /** Its UN number or its class is missing (Council Outlay 19, C4). */ unnamed: boolean; /** "no MSDS and no Dangerous Goods Declaration on file"; "" for both there, or not known. */ papers: string }[];
  /** The classes among them, each once. */
  classes: string[];
  notStackable: number;
  outOfGauge: number;
  temperatureControlled: number;
  /** Two or more classes share the box: segregation is to be checked. */
  mixedClasses: boolean;
  /** Dangerous shipments with no UN number and class. */
  unnamed: number;
}

/** The safety papers a dangerous shipment still lacks: a warning, nothing waits for them. */
export const safetyPapersWords = (missing: readonly string[] | undefined): string => (missing && missing.length > 0 ? `no ${missing.join(" and no ")} on file` : "");

/** A box's dangerous and special cargo, from the rows aboard; null when it holds none of it. */
export function specialCargoOf(box: BoxUtilization): SpecialCargo | null {
  const counted = box.rows.filter(isAboard);
  const dangerous = counted.filter((r) => r.dangerous).map((r) => ({ shipmentId: r.shipmentId, jobNumber: r.jobNumber, customer: r.customer, adr: r.adr ?? [], unnamed: r.dangerousUnnamed ?? (r.adr ?? []).length === 0, papers: safetyPapersWords(r.safetyPapersMissing) }));
  const count = (pick: (r: BoxRow) => boolean) => counted.filter(pick).length;
  const [notStackable, outOfGauge, temperatureControlled] = [count((r) => r.notStackable), count((r) => r.outOfGauge), count((r) => r.temperatureControlled)];
  if (dangerous.length === 0 && notStackable + outOfGauge + temperatureControlled === 0) return null;
  const classes = [...new Set(dangerous.flatMap((d) => d.adr.flatMap((a) => /class (\S+)/.exec(a)?.[1] ?? [])))].sort();
  return { dangerous, classes, notStackable, outOfGauge, temperatureControlled, mixedClasses: classes.length > 1, unnamed: dangerous.filter((d) => d.unnamed).length };
}

/** How full the box is, for the tile: "92% full", "Over: 104%", "Empty", or a dash when the type has no capacity. */
export function fullWords(box: BoxUtilization): string {
  if (box.fullPct === null) return "—";
  if (box.totals.shipments === 0 && !box.waiting) return "Empty";
  return box.fullPct > 100 ? `Over: ${box.fullPct}%` : `${box.fullPct}% full`;
}

export type BoxFill = interfaces.BoxFill;

/** The fill in short of a box read in full: what the sailing's header shows, the same as its row on the list. */
export function fillOfBox(box: BoxUtilization): BoxFill {
  const short = (meter: BoxMeter | null) => (meter ? { pct: meter.pct, state: meter.state } : null);
  return {
    volume: short(box.volume),
    weight: short(box.weight),
    fullPct: box.fullPct,
    shipments: box.totals.shipments,
    missing: box.rows.filter((r) => isAboard(r) && (r.weightMissing || r.volumeMissing)).length,
    ...(box.waiting ? { waiting: box.waiting.length } : {}),
    ...(box.perContainer?.containers.some(isContainerOver) ? { containersOver: box.perContainer.containers.filter(isContainerOver).length } : {}),
  };
}

/**
 * A box's fill as one line of words, for a tooltip and for screen readers: "Volume 80%, weight 91%
 * (nearly full) · 5 shipments · 1 without a figure".
 */
export function fillWords(fill: BoxFill): string {
  const state = (s: BoxMeter["state"]) => (s === "nearly_full" ? " (nearly full)" : s === "over" ? " (over the limit)" : s === "beyond" ? " (more than the box takes)" : "");
  const meters = [fill.volume && `volume ${fill.volume.pct}%${state(fill.volume.state)}`, fill.weight && `weight ${fill.weight.pct}%${state(fill.weight.state)}`].filter(Boolean).join(", ");
  const parts = [
    meters ? meters.charAt(0).toUpperCase() + meters.slice(1) : "No capacity known for this container type",
    `${fill.shipments} ${fill.shipments === 1 ? "shipment" : "shipments"}`,
    !!fill.waiting && `${waitingWords(fill.waiting)}, counted in`,
    !!fill.containersOver && `${fill.containersOver === 1 ? "1 container" : `${fill.containersOver} containers`} over a limit of ${fill.containersOver === 1 ? "its" : "their"} own`,
    fill.missing > 0 && `${fill.missing} without a figure`,
  ];
  return parts.filter(Boolean).join(" · ");
}

/** What a shipment's box figures are read from. */
type BoxCargo = Parameters<typeof shipmentCargoFigures>[0] & { containers?: { id?: string | null; packages?: string; grossWeight: string; volume: string }[] | null };

/**
 * What a shipment brings into a box, by the box's own rule (server lib/boxUtilization boxFigures): its Dimensions lines, a
 * figure they lack from its typed totals, and one it has in neither from its containers together. Link shipments and a row
 * whose box is still being read say what the box will count.
 */
export const boxCargoOf = (s: BoxCargo): { colli: number; weightKg: number; volumeCbm: number } => {
  const own = shipmentCargoFigures({ ...s, containers: null });
  const inContainers = (key: "packages" | "grossWeight" | "volume") => cargoContainers(s).reduce((sum, c) => sum + num(c[key] ?? ""), 0);
  return roundedFigures({
    colli: own.colli || inContainers("packages"),
    weightKg: own.weightKg || inContainers("grossWeight"),
    volumeCbm: own.volumeCbm || inContainers("volume"),
  });
};

/** What shipments about to be linked would add to the box. */
export interface AddedCargo {
  shipments: number;
  weightKg: number;
  volumeCbm: number;
}

/**
 * The warning before shipments are linked or moved to a box they would overfill: which limit they
 * would pass and by how much. null when the box still takes them, or has no capacity to judge by.
 * A warning only: the overflow is the user's decision, and neither is ever refused for it.
 */
export function overfillWarning(box: BoxUtilization, added: AddedCargo, doing: "link" | "move" = "link"): string | null {
  if (added.shipments === 0) return null;
  const after = (kind: MeterKind, meter: BoxMeter | null, more: number) => {
    if (!meter) return null;
    const used = usedWith(kind, meter, more);
    return { over: used - meter.limit, pct: Math.max(101, Math.round((used / meter.limit) * 100)) };
  };
  const [volume, weight] = [after("volume", box.volume, added.volumeCbm), after("weight", box.weight, added.weightKg)];
  const overs = [volume && volume.over > 0 && `volume to ${volume.pct}% (over by ${overBy("volume", volume.over)})`, weight && weight.over > 0 && `weight to ${weight.pct}% (over by ${overBy("weight", weight.over)})`].filter(Boolean);
  if (overs.length === 0) return null;
  return `${doing === "move" ? "Moving" : "Linking"} ${added.shipments === 1 ? "this shipment" : `these ${added.shipments} shipments`} would bring the box's ${overs.join(" and its ")}. You can still ${doing} ${added.shipments === 1 ? "it" : "them"}.`;
}

/** How full the box is once shipments are moved to it: "After the move: volume 82%, weight 60%". null with nothing counted to move, or no capacity known. */
export function fillAfterWords(box: BoxUtilization, added: AddedCargo): string | null {
  if (added.shipments === 0) return null;
  const pct = (kind: MeterKind, meter: BoxMeter, more: number) => wholePct((usedWith(kind, meter, more) / meter.limit) * 100);
  const meters = [box.volume && `volume ${pct("volume", box.volume, added.volumeCbm)}%`, box.weight && `weight ${pct("weight", box.weight, added.weightKg)}%`].filter(Boolean);
  return meters.length > 0 ? `After the move: ${meters.join(", ")}` : null;
}

/** What the move dialogs say of the sailing picked: the warning, else its fill after the move, or that its box could not be read (`failed`). Nothing while its box is being read, or was read before its container type was changed: its limits are the old ones. */
export function moveFillWords(box: BoxUtilization | null, failed: boolean, target: { containerType: string } | undefined, added: AddedCargo): { warning: string | null; after: string | null } {
  if (!target) return { warning: null, after: null };
  if (!box) return { warning: failed ? roomUnknownWords(null, true) : null, after: null };
  if (box.containerType !== target.containerType) return { warning: null, after: null };
  return { warning: overfillWarning(box, added, "move"), after: fillAfterWords(box, added) };
}

/** What "Put on a sailing" and a service's waiting shipments say of the sailing picked: the warning Link shipments gives, or that its box could not be read. Nothing before a sailing is picked, or for a box read before its container type was changed. */
export function putFillWords(box: BoxUtilization | null, failed: boolean, target: { containerType: string } | undefined, added: AddedCargo): string | null {
  if (!target) return null;
  if (!box) return failed ? roomUnknownWords(null, true) : null;
  return box.containerType === target.containerType ? overfillWarning(box, added) : null;
}

/** What the rows of a box would bring to another one when moved: a cancelled shipment counts in no box; one Short-shipped on the old one counts in the new. */
export const movedCargo = (rows: readonly Pick<BoxRow, "counted" | "weightKg" | "volumeCbm">[]): AddedCargo =>
  rows.filter((r) => r.counted).reduce((sum, r) => ({ shipments: sum.shipments + 1, weightKg: sum.weightKg + r.weightKg, volumeCbm: sum.volumeCbm + r.volumeCbm }), { shipments: 0, weightKg: 0, volumeCbm: 0 });

/**
 * Why a shipment is an odd one in a box of a service of this mode, or null when it belongs there:
 * another mode of transport, or - in a consolidation box - a shipment with a container of its own
 * (Full Load) or a project shipment. Such a shipment is not linked. Both are read trimmed and in any
 * case, as the server reads them: the server holds the same rule (lib/coLoadingSailing oddInBox).
 */
export function oddInBox(
  serviceMode: string,
  shipment: { freightMode?: string | null; loadType?: string | null; tradeDirection?: string | null },
  serviceDirection?: string | null,
): string | null {
  const same = (value: string, name: string) => value.trim().toLowerCase() === name.toLowerCase();
  const mode = (shipment.freightMode ?? "").trim();
  const load = shipment.loadType ?? "";
  const wanted: Record<string, string> = { sea_lcl: "Sea Freight", sea_fcl: "Sea Freight", air: "Air Freight", rail: "Rail Freight", road: "Road Freight" };
  const want = wanted[serviceMode];
  if (want && mode && !same(mode, want)) return mode;
  // An import shipment in an export box, or the other way round (the server refuses it: lib/coLoadingSailing otherDirection).
  const trade = (shipment.tradeDirection ?? "").trim().toLowerCase();
  const box = (serviceDirection ?? "").trim().toLowerCase();
  const sides = ["import", "export"];
  if (sides.includes(trade) && sides.includes(box) && trade !== box) return trade === "import" ? "Import" : "Export";
  if (serviceMode === "sea_lcl") return ["Full Load", "Project Shipment"].find((name) => same(load, name)) ?? null;
  return null;
}

/** The shipments of a list still waiting for a box: not the cancelled ones, nor those of another kind than the box is for. */
export const waitingForBox = <T extends { status?: string | null; freightMode?: string | null; loadType?: string | null; tradeDirection?: string | null }>(
  shipments: readonly T[],
  serviceMode: string,
  serviceDirection?: string | null,
): T[] => shipments.filter((s) => s.status !== CANCELLED_STATUS && !oddInBox(serviceMode, s, serviceDirection));

/** Why the picked shipments cannot be linked as they are: some are not what the box is for (the server refuses them: Council Review 7, K3). null when none is odd. */
export function oddWarning(kinds: string[]): string | null {
  if (kinds.length === 0) return null;
  const named = [...new Set(kinds)].join(", ");
  return kinds.length === 1 ? `This shipment is ${named}: not what this box is for. Untick it to link the others.` : `${kinds.length} of these shipments are not what this box is for (${named}). Untick them to link the others.`;
}

/**
 * Why a shipment linked to a sailing no longer matches the sailing's service, or null while it does: its Service Name
 * (trimmed and in any case, as linking reads it) or its kind (oddInBox) was changed after it was linked. A remark only:
 * it stays linked and counted.
 */
export function notThisServiceWords(
  shipment: { serviceName?: string | null; freightMode?: string | null; loadType?: string | null; tradeDirection?: string | null },
  service: { serviceName: string; mode: string; direction?: string | null },
): string | null {
  const [mine, own] = [(shipment.serviceName ?? "").trim(), service.serviceName.trim()];
  const kind = oddInBox(service.mode, shipment, service.direction);
  const why = [own && mine.toLowerCase() !== own.toLowerCase() ? `its Service Name is ${mine ? `"${mine}"` : "empty"}, not "${own}"` : "", kind ? `it is ${kind}, which this box is not for` : ""].filter(Boolean);
  if (why.length === 0) return null;
  return `It no longer matches this sailing's service: ${why.join(", and ")}. It stays linked and counts in the box: correct the shipment, or take it off the sailing.`;
}

/** Why Link shipments cannot say whether the ticked shipments fit: the box is still being read, or could not be. Null once it is read. */
export const roomUnknownWords = (box: BoxUtilization | null, failed: boolean): string | null =>
  box ? null : failed ? "How full the box is could not be read, so whether these shipments fit cannot be checked." : "The box is still being read, so whether these shipments fit cannot be checked yet.";

/** What the ticked shipments would add to the box: not those the box is not for (`odd`), which the server refuses. */
export function linkedCargo(ticked: readonly ({ weightKg: number; volumeCbm: number; odd: string | null } | undefined)[]): AddedCargo {
  const taken = ticked.filter((c) => !c?.odd);
  return { shipments: taken.length, weightKg: taken.reduce((sum, c) => sum + (c?.weightKg ?? 0), 0), volumeCbm: taken.reduce((sum, c) => sum + (c?.volumeCbm ?? 0), 0) };
}

/** The most shipments taken off a sailing that its history gives: the last ones (api repositories/coLoadingSailing removedFrom). */
const REMOVED_LIST_MAX = 200;
/** The heading's count of the shipments taken off: "(3)", or "(the last 200)" where older ones may be left out. */
export const removedCountWords = (listed: number): string => (listed >= REMOVED_LIST_MAX ? `(the last ${listed})` : `(${listed})`);

/** Why a shipment was taken off a sailing, in words. */
export function removedReasonWords(r: { reason: string; note?: string; movedTo?: string }): string {
  if (r.reason === "moved") return `Moved to ${r.movedTo || "another sailing"}${r.note ? `: ${r.note}` : ""}`;
  if (r.reason === "cancelled") return `To the waiting list: the sailing was cancelled${r.note ? `: ${r.note}` : ""}`;
  // Taken off a sailing no longer Open: the reason typed then (Owl Council 2, C11).
  return r.reason === "shipment_deleted" ? "The shipment was deleted" : r.reason === "removed" ? `Removed by hand${r.note ? `: ${r.note}` : ""}` : "Not recorded";
}

/** A sailing's containers in words: "40' HC", or "2 × 40' HC" when it has several. */
export const containersWords = (s: { containerType: string; containerCount?: number }): string => ((s.containerCount ?? 1) > 1 ? `${s.containerCount} × ${s.containerType}` : s.containerType);

/** The remark when shipments are linked after the sailing's cut-off (`passed`), `shown` as the app writes it; null before it. The reason is asked for beside it. */
export const cutoffWarning = (passed: boolean, shown: string): string | null => (passed ? `The cut-off of this sailing was ${shown}.` : null);


/** A shipment's change since it was linked, in words: "+2.4 cbm, +350 kg since linked"; "" for none (Council Outlay 14, C4). The server words its alert the same. */
export function sinceLinkedWords(change: { weightKg: number; volumeCbm: number } | null | undefined): string {
  if (!change) return "";
  const signed = (value: number, unit: string, decimals: number) => `${value > 0 ? "+" : "−"}${Math.abs(value).toLocaleString("en-US", { maximumFractionDigits: decimals })} ${unit}`;
  const parts = [change.volumeCbm !== 0 ? signed(change.volumeCbm, "cbm", 2) : "", change.weightKg !== 0 ? signed(change.weightKg, "kg", 0) : ""].filter(Boolean);
  return parts.length ? `${parts.join(", ")} since linked` : "";
}
