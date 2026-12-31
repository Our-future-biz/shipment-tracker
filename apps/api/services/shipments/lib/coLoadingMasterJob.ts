// A Co-Loading sailing's Master Job (Council Outlay 14, C2, D16: one Master Job per sailing): made
// from the sailing with its shipments, or an existing one linked. The Master Job's own code copies
// its fields onto its shipments and carries the tracking; the sailing only remembers which one is
// its own, and shows its Master B/L, container numbers and seals. Pure.

import type { PieceSizes } from "../../../lib/cargoVolume";
import { num } from "./cargoProjection";
import { factChanges, oddInBox, placeKey, sailingWeek, stageHasLeft, type FactChange } from "./coLoadingSailing";
import { CANCELLED_STATUS, freightModeOf } from "./fieldDefaults";
import { dimensionFiguresFilled } from "./remeasureNotice";
import { czDay } from "./trackingEvents";

export interface MasterJobShipment {
  shipmentId: string;
  jobNumber: string;
  customer: string;
  /** The Master Job the shipment is in; null when it is in none. */
  masterJobId: string | null;
  /** Its mark in the box (lib/coLoadingLoadState). */
  loadState?: string | null;
}

export interface SailingMasterJobRow {
  shipmentId: string;
  jobNumber: string;
  customer: string;
  /** "on": in the sailing's Master Job. "other": in another Master Job. "none": in no Master Job. */
  place: "on" | "other" | "none";
  /** Marked Short-shipped: it was left behind, so it is not offered for this box's Master Job. */
  shortShipped?: true;
}

/** The sailing's shipments beside its Master Job, by job number. With no Master Job (null) none is "on". */
export function masterJobRows(shipments: readonly MasterJobShipment[], masterJobId: string | null): SailingMasterJobRow[] {
  return shipments
    .map((s): SailingMasterJobRow => ({ shipmentId: s.shipmentId, jobNumber: s.jobNumber, customer: s.customer, place: s.masterJobId ? (s.masterJobId === masterJobId ? "on" : "other") : "none", ...(s.loadState === "short_shipped" ? { shortShipped: true as const } : {}) }))
    .sort((a, b) => a.jobNumber.localeCompare(b.jobNumber));
}

/**
 * Why these shipments cannot be put on the sailing's Master Job, or null: each must be on the
 * sailing, and one in another Master Job is first taken off that one by hand - moving it would
 * take the other Master Job's containers and cost shares from it without anybody asking. One marked
 * Short-shipped was not in the box: it goes on only once a person confirmed it (`shortShippedConfirmed`).
 */
export function putOnRefusal(shipmentIds: readonly string[], rows: readonly SailingMasterJobRow[], shortShippedConfirmed = false): string | null {
  if (shipmentIds.length === 0) return "Tick the shipments to put on the Master Job.";
  const picked = shipmentIds.map((id) => rows.find((r) => r.shipmentId === id));
  if (picked.some((r) => !r)) return "A ticked shipment is no longer on this sailing: read the list again.";
  const other = picked.filter((r) => r!.place === "other").map((r) => r!.jobNumber);
  if (other.length > 0) return `${other.join(", ")} ${other.length === 1 ? "is" : "are"} in another Master Job: take ${other.length === 1 ? "it" : "them"} off that one first.`;
  const behind = picked.filter((r) => r!.shortShipped && r!.place === "none").map((r) => r!.jobNumber);
  if (behind.length > 0 && !shortShippedConfirmed)
    return `${behind.join(", ")} ${behind.length === 1 ? "is marked Short-shipped: it was" : "are marked Short-shipped: they were"} not in this box. Tick and confirm ${behind.length === 1 ? "it" : "them"} separately to put ${behind.length === 1 ? "it" : "them"} on its Master Job.`;
  return null;
}

/** What each mode's sailing is for, in words: the Master Job linked to it is of the same kind. */
const SAILING_KIND: Record<string, string> = { sea_lcl: "Sea LCL", sea_fcl: "Sea Freight", air: "Air Freight", rail: "Rail Freight", road: "Road Freight" };

interface Kinded {
  freightMode?: string | null;
  loadType?: string | null;
  tradeDirection?: string | null;
}

/**
 * Why this Master Job cannot be the Master Job of a sailing of this service, or null: one of another mode of transport,
 * another filling or the opposite direction takes none of the sailing's shipments, and its costs would be read as the
 * box's. Judged as a shipment in the box is (oddInBox), by the Master Job's own fields and, where it has none, by those
 * of its shipments that are not cancelled.
 */
export function masterJobKindRefusal(
  service: { mode: string; direction: string },
  masterJob: Kinded & { mczNumber: string },
  houses: readonly (Kinded & { jobNumber: string; status?: string | null })[],
): string | null {
  const kindOf = (house?: Kinded) => {
    const of = (key: keyof Kinded) => (masterJob[key] ?? "").trim() || (house?.[key] ?? "").trim();
    // "Sea" and "Sea FCL" (older rows) are Sea Freight, as everywhere a Master Job's mode is read (lib/masterJobKind modeKey).
    return { freightMode: freightModeOf(of("freightMode")) ?? of("freightMode"), loadType: of("loadType"), tradeDirection: of("tradeDirection") };
  };
  const only = `only ${[SAILING_KIND[service.mode], service.direction].filter(Boolean).join(" ")} Master Jobs can be linked to this sailing.`;
  const own = oddInBox(service.mode, kindOf(), service.direction);
  if (own) return `${masterJob.mczNumber} is ${own}: ${only}`;
  for (const house of houses) {
    if ((house.status ?? "") === CANCELLED_STATUS) continue;
    const odd = oddInBox(service.mode, kindOf(house), service.direction);
    if (odd) return `${masterJob.mczNumber} holds ${house.jobNumber}, which is ${odd}: ${only}`;
  }
  return null;
}

/**
 * Why these shipments of the sailing cannot go on its Master Job, or null: they are of another kind than the sailing by now
 * (oddInBox), and a Master Job of them is one that could not be linked to it (masterJobKindRefusal).
 */
export function oddOnMasterJobRefusal(service: { mode: string; direction: string }, shipments: readonly (Kinded & { jobNumber: string })[]): string | null {
  const odd = shipments.flatMap((s) => {
    const what = oddInBox(service.mode, { freightMode: freightModeOf(s.freightMode ?? "") ?? s.freightMode ?? "", loadType: s.loadType ?? "", tradeDirection: s.tradeDirection }, service.direction);
    return what ? [`${s.jobNumber} is ${what}`] : [];
  });
  if (odd.length === 0) return null;
  const kind = [SAILING_KIND[service.mode], service.direction].filter(Boolean).join(" ");
  return `${odd.join(", ")}: only ${kind} shipments go on the Master Job of this sailing. Nothing was put on it: untick ${odd.length === 1 ? "it" : "them"} to go on with the others.`;
}

/** A sailing beside its Master Job: what the sailing would change on it, and what differs and is only shown. */
export interface MasterJobFactsDiff {
  changes: FactChange[];
  /** In words as they are shown, dates the app's way. */
  mismatches: { label: string; masterJob: string; sailing: string }[];
}

/**
 * What differs between a sailing and its Master Job. The vessel, voyage, ETD and Closing Date may be changed from the
 * sailing after a question; the ports, the HUB and the ATD are only shown. Once the Master Job has an ATD, the sailing's
 * departure date is the day it left, no plan: its ETD and Closing Date are then left as they are. A sailing that has
 * left beside a Master Job with no ATD is said too (only shown): its shipments have none from it.
 */
export function masterJobFactsDiff(
  sailing: { vessel: string; voyage: string; departureDate: string | null; cutoffDate: string | null; pol: string; pod: string; hub: string; stage: string },
  masterJob: { vessel?: string | null; voyage?: string | null; estimatedDeparture?: string | null; closingDate?: string | null; actualDeparture?: string | null; pol?: string | null; pod?: string | null; hub?: string | null },
): MasterJobFactsDiff {
  const left = !!masterJob.actualDeparture;
  const changes = factChanges(sailing, masterJob).filter((c) => !left || c.field === "vessel" || c.field === "voyage");
  const mismatches: MasterJobFactsDiff["mismatches"] = [];
  for (const [label, mine, theirs] of [
    ["Port of Loading", masterJob.pol, sailing.pol],
    ["Port of Discharge", masterJob.pod, sailing.pod],
    ["HUB", masterJob.hub, sailing.hub],
  ] as const) {
    const own = (mine ?? "").trim();
    if (own && (theirs ?? "").trim() && placeKey(own) !== placeKey(theirs)) mismatches.push({ label, masterJob: own, sailing: theirs });
  }
  if (left && stageHasLeft(sailing.stage) && sailing.departureDate && sailing.departureDate !== masterJob.actualDeparture)
    mismatches.push({ label: "ATD", masterJob: czDay(masterJob.actualDeparture!), sailing: czDay(sailing.departureDate) });
  if (!left && stageHasLeft(sailing.stage)) mismatches.push({ label: "ATD", masterJob: "none yet", sailing: sailing.departureDate ? czDay(sailing.departureDate) : "not given" });
  return { changes, mismatches };
}

/** Whether the differences a person confirmed are still the ones there are: neither the sailing nor its Master Job changed since. */
export const sameChanges = (seen: readonly { field: string; old: string; next: string }[], now: readonly { field: string; old: string; next: string }[]): boolean => {
  const keys = (list: readonly { field: string; old: string; next: string }[]) => JSON.stringify(list.map((c) => [c.field, c.old, c.next]).sort());
  return keys(seen) === keys(now);
};

/** The part of a shipment that is in one of its containers. */
export interface ContainerPart {
  colli: number;
  weightKg: number;
  volumeCbm: number;
}

/**
 * What a shipment has in one of its containers, by the rule the box counts it (dimensionFiguresFilled): that container's
 * cargo dimension lines, a figure they lack from the container's own row, the colli last from its cargo lines. A figure
 * nobody gave for that container is 0: not known.
 */
export function containerPart(
  container: { packages: string; grossWeight: string; volume: string },
  items: readonly { pieces: string; grossWeight: string }[],
  dimensions: readonly (PieceSizes & { pieces: string; weightPerPcKg: string })[],
): ContainerPart {
  const sum = (pick: (i: { pieces: string; grossWeight: string }) => string) => items.reduce((t, i) => t + num(pick(i)), 0);
  return dimensionFiguresFilled({
    pcs: String(num(container.packages) || sum((i) => i.pieces)),
    totalWeightTons: String((num(container.grossWeight) || sum((i) => i.grossWeight)) / 1000),
    totalVolumeCbm: String(num(container.volume)),
    cargoDimensions: dimensions,
  });
}

export interface MasterJobFacts {
  vessel: string;
  voyage: string;
  estimatedDeparture: string | null;
  closingDate: string | null;
}

/**
 * What a Master Job made from a sailing takes from it: the vessel and voyage (not a week, which
 * names no vessel), the departure date as its ETD and the cut-off as its Closing Date - the four
 * facts "Copy to shipments" writes - and only where the Master Job has none of its own. The vessel
 * and the voyage go as a pair to a Master Job that has neither; one that names the sailing's own ship
 * and no voyage takes the voyage (SHP-2821). The voyage never goes beside another ship's vessel: it
 * would name a voyage of that ship, and the Master Job writes the pair onto every house. Beside another ship's vessel the sailing's dates are not taken either: they belong
 * to the sailing's ship, and the card shows what differs. The ports and the HUB are not taken: a Master Job writes them onto every shipment,
 * and a shipment's own may rightly differ.
 */
export function factsForMasterJob(sailing: { vessel: string; voyage: string; departureDate: string | null; cutoffDate: string | null }, has: MasterJobFacts): Partial<MasterJobFacts> {
  const named = sailingWeek(sailing.vessel) === null;
  const out: Partial<MasterJobFacts> = {};
  if (named && sailing.vessel && !has.vessel.trim() && !has.voyage.trim()) {
    out.vessel = sailing.vessel;
    if (sailing.voyage) out.voyage = sailing.voyage;
  }
  const sameShip = has.vessel.trim().toLowerCase() === sailing.vessel.trim().toLowerCase();
  if (named && has.vessel.trim() && sameShip && !has.voyage.trim() && sailing.voyage) out.voyage = sailing.voyage;
  const otherShip = named && !!has.vessel.trim() && !sameShip;
  if (otherShip) return out;
  if (sailing.departureDate && !has.estimatedDeparture) out.estimatedDeparture = sailing.departureDate;
  if (sailing.cutoffDate && !has.closingDate) out.closingDate = sailing.cutoffDate;
  return out;
}
