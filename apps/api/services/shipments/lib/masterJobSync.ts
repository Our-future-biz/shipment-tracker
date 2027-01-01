import { randomUUID } from "node:crypto";
import { containerType } from "../../../lib/containerTares";
import { cargoTotals, normalizeContainerNumber, num, projectCargo, type DimensionCargo, type ItemCargo } from "./cargoProjection";
import { placeCodeOf } from "../../../lib/geo/format";
import { normaliseName } from "../../../lib/personName";
import type { ContainerLine, MasterJobContainerChange, MasterJobContainerDifference } from "../interfaces/interfaces";

// Pure rules for how a master job's MBL details flow onto its house shipments.
// The master job is the source of truth: a synced field on the master job
// overwrites the same field on every linked shipment.

/** Master-job fields copied onto every linked shipment (same name on both tables). */
export const MASTER_JOB_SYNCED_FIELDS = [
  "masterBolNumber",
  "masterBolType",
  "pol",
  "pod",
  "hub",
  "serviceName",
  "loadType",
  "shippingLine",
  "estimatedDeparture",
  "estimatedArrival",
  "actualDeparture",
  "actualArrival",
  "etaWarehouse",
  // From the booking confirmation.
  "bookingNumber",
  "closingDate",
  "vgmClosing",
  "siClosing",
  "closingTime",
  "vgmClosingTime",
  "siClosingTime",
  "amsDeadline",
  "amsDeadlineTime",
  "isfDeadline",
  "isfDeadlineTime",
  "releaseReference",
  "releaseDepot",
  "redeliveryReference",
  "redeliveryDepot",
  "supplierPic",
  "vessel",
  "voyage",
] as const;

export type MasterJobSyncedField = (typeof MASTER_JOB_SYNCED_FIELDS)[number];

const SYNCED = new Set<string>(MASTER_JOB_SYNCED_FIELDS);

/**
 * The synced values to write onto a house. With `changedOnly` (a save on the
 * master job) every synced key in it is written, blanks included — clearing a
 * field on the master job clears it on the houses; a blank it had already is no
 * change and clears nothing there (MJ31-4104). Without it (a shipment just
 * linked) only filled-in values are written, so an empty master job never
 * wipes data the house already has. A time goes with its day: one saved alone
 * takes the master job's day along, and none is written without a day (MJ30-0957).
 */
export function syncedShipmentData(
  masterJob: Record<string, unknown>,
  changedOnly?: Record<string, unknown>,
): Partial<Record<MasterJobSyncedField, string | null>> {
  const out: Record<string, string | null> = {};
  if (changedOnly) {
    const stillBlank = (key: string) => !changedOnly[key] && !masterJob[key];
    for (const key of Object.keys(changedOnly)) {
      // A blank time goes with the day saved beside it, when that is another day than before.
      const date = TIME_OF_DATE[key as MasterJobPrefilledField];
      if (stillBlank(key) && !(date && date in changedOnly && !stillBlank(date) && changedOnly[date] !== masterJob[date])) continue;
      if (SYNCED.has(key)) out[key] = (changedOnly[key] as string | null) ?? null;
    }
    for (const [time, date] of Object.entries(TIME_OF_DATE)) {
      if (!(time in out)) continue;
      if (!(date in out)) {
        // The master job has no day yet: the houses keep their own day and time.
        if (!masterJob[date]) delete out[time];
        else if (out[time]) out[date] = masterJob[date] as string;
      } else if (!out[date]) out[time] = "";
    }
    // And a day set now takes a time saved before it.
    for (const [time, date] of Object.entries(TIME_OF_DATE)) {
      if (out[date] && !(time in out) && !masterJob[date] && masterJob[time]) out[time] = masterJob[time] as string;
    }
    return out;
  }
  for (const key of MASTER_JOB_SYNCED_FIELDS) {
    const value = masterJob[key];
    if (value != null && value !== "") out[key] = value as string;
  }
  for (const [time, date] of Object.entries(TIME_OF_DATE)) if (!out[date]) delete out[time];
  return out;
}

/** The days a box has of its sailing, planned and actual. */
const BOX_DAYS = ["estimatedDeparture", "estimatedArrival", "actualDeparture", "actualArrival"] as const satisfies readonly MasterJobSyncedField[];
/** The closings of a box's sailing, each with its hour. */
const BOX_CLOSINGS = [
  ["closingDate", "closingTime"],
  ["vgmClosing", "vgmClosingTime"],
  ["siClosing", "siClosingTime"],
  ["amsDeadline", "amsDeadlineTime"],
  ["isfDeadline", "isfDeadlineTime"],
] as const satisfies readonly (readonly [MasterJobSyncedField, MasterJobSyncedField])[];
/** What only the cargo in the box has of its sailing: the vessel, those days and the closings. */
const BOX_FACTS = new Set<string>(["vessel", "voyage", ...BOX_DAYS, ...BOX_CLOSINGS.flat()] satisfies MasterJobSyncedField[]);

/** Whether this field is one a shipment left behind keeps to itself (withoutBoxFacts). */
export const isBoxFact = (field: string): boolean => BOX_FACTS.has(field);

/**
 * The master job's values for a shipment that is on it but was not in its box: Short-shipped on the Co-Loading sailing
 * the master job belongs to (owner's decision, 24 Dec 2026). It keeps its own vessel, voyage, ETD, ETA, ATD, ATA and
 * closings (a closing of the sailing it missed would hide its own, MJ32), whichever way the master job writes onto it - its link, a save, the tracking.
 */
export function withoutBoxFacts<T>(synced: Partial<Record<MasterJobSyncedField, T>>): Partial<Record<MasterJobSyncedField, T>> {
  return Object.fromEntries(Object.entries(synced).filter(([key]) => !isBoxFact(key))) as Partial<Record<MasterJobSyncedField, T>>;
}

export type BoxFacts = Partial<Record<"vessel" | "voyage" | (typeof BOX_DAYS)[number] | (typeof BOX_CLOSINGS)[number][number], string | null>>;

/** Two names of vessels, both known, are of two ships: capitals, accents and spaces make no other one. */
const otherShip = (a: unknown, b: unknown): boolean => {
  const [one, two] = [normaliseName(String(a ?? "")), normaliseName(String(b ?? ""))];
  return !!one && !!two && one !== two;
};

/**
 * What a shipment that is in the master job's box after all takes of it at once: its vessel and voyage as one - a voyage
 * is one of its vessel, so with none on the master job the shipment's own stays on the same ship - and the days and closings it has.
 */
export function boxFactsOf(masterJob: BoxFacts, house: BoxFacts): BoxFacts {
  const { vessel, voyage } = masterJob;
  return {
    ...(vessel || voyage ? { vessel: vessel ?? "" } : {}),
    ...(voyage || (house.voyage && otherShip(vessel, house.vessel)) ? { voyage: voyage ?? "" } : {}),
    ...Object.fromEntries(BOX_DAYS.filter((day) => masterJob[day]).map((day) => [day, masterJob[day]])),
    ...Object.fromEntries(BOX_CLOSINGS.filter(([day]) => masterJob[day]).flatMap(([day, time]) => [[day, masterJob[day]], ...(masterJob[time] ? [[time, masterJob[time]]] : [])])),
  };
}

/**
 * What the box gave a shipment left on its master job that did not sail in it (Short-shipped after the departure): of the
 * facts boxFactsOf gives, those it still holds as the master job's. Its vessel and voyage go as one - a voyage is one of
 * its vessel - and stay when it names another ship or another voyage of its own.
 */
export function boxFactsTakenBack(masterJob: BoxFacts, house: BoxFacts): BoxFacts {
  const same = (field: keyof BoxFacts) => !!house[field] && house[field] === masterJob[field];
  const otherVoyage = !!house.voyage && !!masterJob.voyage && house.voyage !== masterJob.voyage;
  const ownVessel = !!house.vessel && !same("vessel");
  const sailing = (same("vessel") || same("voyage")) && !ownVessel && !otherVoyage;
  return {
    ...(sailing && house.vessel ? { vessel: "" } : {}),
    ...(sailing && house.voyage ? { voyage: "" } : {}),
    ...Object.fromEntries(BOX_DAYS.filter(same).map((day) => [day, null])),
    ...Object.fromEntries(BOX_CLOSINGS.filter(([day]) => same(day)).flatMap(([day, time]) => [[day, null], ...(house[time] ? [[time, ""]] : [])])),
  };
}

/**
 * A save of the master job's vessel or voyage alone, for a shipment that shows another of the other one: both go, so it
 * never has one ship's vessel with another ship's voyage. With no voyage on the master job, another ship blanks the old
 * one's; the same ship written otherwise, or one given to a shipment that names none, leaves it.
 */
export function withWholeVessel<T extends Partial<Record<MasterJobSyncedField, unknown>>>(synced: T, masterJob: BoxFacts, house: BoxFacts): T {
  const pairs = [["vessel", "voyage"], ["voyage", "vessel"]] as const;
  for (const [sent, other] of pairs) {
    if (sent in synced && !(other in synced) && masterJob[other] && masterJob[other] !== house[other]) return { ...synced, [other]: masterJob[other] };
  }
  if ("vessel" in synced && !("voyage" in synced) && !masterJob.voyage && house.voyage && otherShip(synced.vessel, house.vessel)) return { ...synced, voyage: "" };
  return synced;
}

/**
 * A save of the master job that only clears a time, for a shipment that has that date on a day of its own: the
 * shipment's time is of its own day, so both stay. The page sends the day with its time, also when it is as it was.
 */
export function withoutOwnDaysTimes(
  synced: Partial<Record<MasterJobSyncedField, string | null>>,
  masterJob: Record<string, unknown>,
  house: Record<string, unknown>,
): Partial<Record<MasterJobSyncedField, string | null>> {
  const values = synced as Record<string, string | null | undefined>;
  const own = new Set<string>();
  for (const [time, date] of Object.entries(TIME_OF_DATE)) {
    const timeAlone = time in values && !values[time] && (!(date in values) || (!!values[date] && values[date] === masterJob[date]));
    if (timeAlone && house[date] && house[date] !== masterJob[date]) own.add(time).add(date);
  }
  return Object.fromEntries(Object.entries(synced).filter(([key]) => !own.has(key))) as typeof synced;
}

/**
 * What a master job made from houses starts with (User Council O10, owner's answer Q6): its own Freight
 * Mode and Trade Direction, which only name it, and the synced fields but the Master B/L. Houses that
 * agree on a Master B/L carry another master job's (step 3 review M3): taken over, two live master
 * jobs would hold it, and a pre-alert or a vendor invoice read by that B/L would find the old one.
 * The Master B/L is typed on the new master job, or comes with a pre-alert (createForMasterBol).
 */
const NOT_PREFILLED = new Set<string>(["masterBolNumber", "masterBolType"]);
export const MASTER_JOB_PREFILLED_FIELDS = ["freightMode", "tradeDirection", ...MASTER_JOB_SYNCED_FIELDS.filter((f) => !NOT_PREFILLED.has(f))] as const;
export type MasterJobPrefilledField = (typeof MASTER_JOB_PREFILLED_FIELDS)[number];

// The place fields, compared by their UN/LOCODE (step 3 review, minor 2): a place is stored as
// "Name (CODE)", and the name of a code may change ("Shanghai Hongqiao International Apt (CNSHA)",
// later "Shanghai (CNSHA)") - the same port all the same. Text that is no "Name (CODE)" compares as it
// is, so a house's bare "CNSHA" is that port too (Shipments review).
const PLACE_FIELDS = new Set<string>(["pol", "pod"]);
const sameAs = (key: string) => (value: string) => (PLACE_FIELDS.has(key) ? (placeCodeOf(value) ?? value) : value);

/** When a house was last written, for which house's text a place agreed on by code takes; 0 when unknown. */
const writtenAt = (house: Record<string, unknown>): number => {
  const at = house.updatedAt ?? house.createdAt;
  const time = at instanceof Date ? at.getTime() : typeof at === "string" ? Date.parse(at) : NaN;
  return Number.isNaN(time) ? 0 : time;
};

// The synced times, each with the date it belongs to.
const TIME_OF_DATE: Partial<Record<MasterJobPrefilledField, MasterJobPrefilledField>> = {
  closingTime: "closingDate",
  vgmClosingTime: "vgmClosing",
  siClosingTime: "siClosing",
  amsDeadlineTime: "amsDeadline",
  isfDeadlineTime: "isfDeadline",
};

/**
 * The values a new master job takes from the houses it is made from: each field every one of them
 * has filled in alike. A field they differ on, or one of them leaves empty, stays empty, so linking
 * them changes nothing on any house (an empty master job field is not written onto a house). A place
 * agrees by its code, and takes the text of the house written last that names it - "Shanghai (CNSHA)"
 * over a newer bare "CNSHA" (Shipments review); linking leaves a house's place that has the master
 * job's code as it is (linkedHouseData, mock council S4-7). A time comes only with its date: on its
 * own it would be a time of no day.
 */
export function agreedHouseValues(houses: readonly Record<string, unknown>[]): Partial<Record<MasterJobPrefilledField, string>> {
  const out: Partial<Record<MasterJobPrefilledField, string>> = {};
  if (houses.length === 0) return out;
  // Newest first: where the houses agree on a place by its code, its text is the latest one written.
  const newest = [...houses].sort((a, b) => writtenAt(b) - writtenAt(a));
  for (const key of MASTER_JOB_PREFILLED_FIELDS) {
    const value = newest[0]![key];
    if (typeof value !== "string" || value === "") continue;
    const compared = sameAs(key);
    if (!newest.every((h) => typeof h[key] === "string" && compared(h[key] as string) === compared(value))) continue;
    const named = PLACE_FIELDS.has(key) ? newest.map((h) => h[key] as string).find((v) => placeCodeOf(v) !== null) : undefined;
    out[key] = named ?? value;
  }
  for (const [time, date] of Object.entries(TIME_OF_DATE) as [MasterJobPrefilledField, MasterJobPrefilledField][]) {
    if (!(date in out)) delete out[time];
  }
  return out;
}

/**
 * The synced values a house just linked takes, without a place it already has by the same code: an
 * older house's "Shanghai Hongqiao International Apt (CNSHA)" is the master job's "Shanghai (CNSHA)",
 * and rewriting its text would change it, with a History entry, for no new port (mock council S4-7).
 * The code is read as agreedHouseValues reads it, so a house's bare "CNSHA" is kept as well, and a
 * bare "DEHAM" on the master job leaves a house's "Hamburg (DEHAM)" as it is (Shipments review).
 */
export function linkedHouseData(
  synced: Partial<Record<MasterJobSyncedField, string | null>>,
  house: Record<string, unknown>,
): Partial<Record<MasterJobSyncedField, string | null>> {
  const out = { ...synced };
  for (const key of ["pol", "pod"] as const) {
    const value = out[key];
    const own = house[key];
    if (typeof value !== "string" || typeof own !== "string") continue;
    const compared = sameAs(key);
    if (compared(own) === compared(value)) delete out[key];
  }
  return out;
}

export interface MasterContainer {
  containerNumber: string;
  sealNumber: string;
  type: string;
  shipmentIds: string[];
}

// A new row brings its own id, so it never takes over the row of a container removed in the same save, with that one's
// free days and cargo (cargoProjection matchContainerRows, MJ30-1064).
const newLine = (): ContainerLine => ({
  id: randomUUID(),
  containerNumber: "",
  sealNumber: "",
  type: "",
  teu: "",
  packages: "",
  packageType: "",
  grossWeight: "",
  volume: "",
});

/**
 * The numbers each container of a shipment had before, by its row id, from its history's "containers" entries (their old
 * values): what tells a number corrected on the shipment from another container (houseContainerLines).
 */
export function formerContainerNumbers(oldValues: readonly (string | null)[]): Map<string, Set<string>> {
  const former = new Map<string, Set<string>>();
  for (const value of oldValues) {
    let rows: unknown;
    try {
      rows = JSON.parse(value ?? "[]");
    } catch {
      continue;
    }
    if (!Array.isArray(rows)) continue;
    for (const { id, containerNumber } of rows as Partial<ContainerLine>[]) {
      const number = normalizeContainerNumber(containerNumber ?? "");
      if (id && number) former.set(id, (former.get(id) ?? new Set()).add(number));
    }
  }
  return former;
}

/**
 * A house's container list after applying the master job's containers, or null
 * when the master job has nothing to say about this house (no container
 * assigned to it and none it gave the house is taken back).
 *
 * Assigned containers come first, taking number, seal and type from the master
 * job; a house row with the same number keeps its id and cargo figures
 * (packages, weight, volume), so its cargo lines stay attached. A seal or type
 * the master job never had does not blank the house's own.
 *
 * `given`: the assignments as they were before (this master job's list before the
 * save, or the containers of the one the house left). A house row is dropped only
 * when it was given to this house there and is assigned to it no more. Every other
 * row is the house's own and stays with its figures, also when its number is on
 * the master job without an assignment (a house just linked). A container the save
 * did not change is not written onto the house again: a seal or type put right on
 * the shipment meanwhile stays (MJ30-1113).
 *
 * `renamed`: a corrected number to the one it was (both as stored): the same
 * container, so the house's row takes the new number with all it holds.
 *
 * `former`: the numbers the house's rows had before (formerContainerNumbers). A container given to the house whose number
 * was corrected on the shipment is that row still: it takes the seal and type changed here and keeps the number typed
 * there, unless this save corrects the number too (SH31-1822). A row with a number the master job lists is that container.
 */
export function houseContainerLines(
  shipmentId: string,
  house: ContainerLine[],
  masterContainers: MasterContainer[],
  given: MasterContainer[] = [],
  renamed: ReadonlyMap<string, string> = new Map(),
  former: ReadonlyMap<string, ReadonlySet<string>> = new Map(),
): ContainerLine[] | null {
  const numberOf = (l: { containerNumber: string }) => normalizeContainerNumber(l.containerNumber);
  const oldNumberOf = (c: MasterContainer) => renamed.get(numberOf(c)) ?? numberOf(c);
  const assigned = masterContainers.filter((c) => c.shipmentIds.includes(shipmentId));
  const had = given.filter((c) => c.shipmentIds.includes(shipmentId));
  // The rows the master job writes or takes back; the others are the house's own.
  const masters = new Set([...assigned, ...had].map(numberOf));

  const before = new Map(given.map((c) => [numberOf(c), c]));
  // Cargo with no container (keptCargo leaves it so) goes into the first one the shipment is newly given.
  const loose = house.filter((l) => !numberOf(l) && !l.sealNumber.trim() && !l.type.trim());
  // The house rows a master job's container took: the loose cargo, and the row a corrected number took over. Such a row
  // with the old number the master job never gave the house is not kept beside it as the house's own as well.
  const taken = new Set<ContainerLine>();
  const intoNew = () => {
    const line = loose.find((l) => !taken.has(l));
    if (line) taken.add(line);
    return line ?? newLine();
  };
  const listed = new Set([...masterContainers, ...given].map(numberOf));
  const correctedOnHouse = (number: string) => house.find((l) => !listed.has(numberOf(l)) && !taken.has(l) && !!former.get(l.id ?? "")?.has(number));
  const lines = assigned.flatMap((c) => {
    const was = before.get(oldNumberOf(c));
    const stays = (key: "sealNumber" | "type") => !!was && had.includes(was) && was[key].trim() === c[key].trim();
    const rows = house.filter((l) => numberOf(l) === oldNumberOf(c));
    if (oldNumberOf(c) === numberOf(c) && stays("sealNumber") && stays("type")) return rows;
    const corrected = rows.length === 0 && was && had.includes(was) ? correctedOnHouse(oldNumberOf(c)) : undefined;
    // Corrected on the shipment into another container the master job lists: the row is in that one, and the old number is
    // not given back beside it (containerDifferences says it is no longer on the shipment).
    if (rows.length === 0 && was && had.includes(was) && house.some((l) => listed.has(numberOf(l)) && !masters.has(numberOf(l)) && !!former.get(l.id ?? "")?.has(oldNumberOf(c)))) return [];
    const match = rows.at(-1) ?? house.find((l) => numberOf(l) === numberOf(c)) ?? corrected;
    if (match) taken.add(match);
    const kept =(key: "sealNumber" | "type") => {
      if (match && stays(key)) return match[key];
      // Blank on the master job: cleared there (it had one before), else simply not known there.
      return c[key] || (was?.[key] ? "" : (match?.[key] ?? ""));
    };
    const keepsNumber = !!match && match === corrected && !!numberOf(match) && oldNumberOf(c) === numberOf(c);
    const line = { ...(match ?? intoNew()), containerNumber: keepsNumber ? match.containerNumber : c.containerNumber, sealNumber: kept("sealNumber"), type: kept("type") };
    const same = match && numberOf(match) === numberOf(line) && match.sealNumber === line.sealNumber && match.type === line.type;
    return [same ? match : line];
  });
  const all = [...lines, ...house.filter((l) => !masters.has(numberOf(l)) && !taken.has(l))];
  // The same rows as they are: nothing to write.
  return all.length === house.length && all.every((l) => house.includes(l)) ? null : all;
}

/**
 * What a shipment's containers have otherwise than the master job that gave them: another seal or type, a number
 * corrected on the shipment (`former`, as houseContainerLines knows it), or none of it left. A seal or type the master
 * job does not have is only not known there, as in houseContainerLines.
 */
export function containerDifferences(
  shipment: { id: string; jobNumber: string },
  house: readonly ContainerLine[],
  masterContainers: readonly MasterContainer[],
  former: ReadonlyMap<string, ReadonlySet<string>> = new Map(),
): MasterJobContainerDifference[] {
  const numberOf = (l: { containerNumber: string }) => normalizeContainerNumber(l.containerNumber);
  const listed = new Set(masterContainers.map(numberOf));
  const taken = new Set<ContainerLine>();
  const correctedOnHouse = (number: string) => {
    const line = house.find((l) => !listed.has(numberOf(l)) && !taken.has(l) && !!former.get(l.id ?? "")?.has(number));
    if (line) taken.add(line);
    return line;
  };
  return masterContainers
    .filter((c) => c.shipmentIds.includes(shipment.id))
    .flatMap((c) => {
      const line = house.filter((l) => numberOf(l) === numberOf(c)).at(-1) ?? correctedOnHouse(numberOf(c));
      const changes: MasterJobContainerChange[] = [];
      if (line && numberOf(line) !== numberOf(c)) changes.push({ field: "containerNumber", onMasterJob: c.containerNumber, onShipment: line.containerNumber });
      for (const field of ["sealNumber", "type"] as const) {
        // The old name of a type is no other type (MJ31-1239).
        const named = (value: string) => (field === "type" ? containerType(value) : value.trim());
        if (line && c[field].trim() && named(line[field]) !== named(c[field])) changes.push({ field, onMasterJob: c[field], onShipment: line[field] });
      }
      if (line && changes.length === 0) return [];
      return [{ containerNumber: c.containerNumber, shipmentId: shipment.id, jobNumber: shipment.jobNumber, removed: !line, changes }];
    });
}

/** A shipment's own stored cargo figures, shown where its lines give none. */
export interface StoredCargo {
  pcs: string;
  typeOfPackages: string;
  totalWeightTons: string | null;
  totalVolumeCbm: string | null;
}

/**
 * A shipment's cargo when containers of its master job go (owner's decision, 24 Dec 2026): it keeps the colli, packages,
 * weight and volume it showed with them, over older ones it has stored. A container that came in their place takes what
 * stood on them, whether it is the only one or one of several (`into`: its id, for their cargo and dimension lines; owner's
 * decision, 30 Dec 2026). With none: `figures`, its stored figures, shown where no line gives any, and `lines`, the
 * containers that stay (`after`) - where they, or its cargo or dimension lines, would show less than before, what went
 * stays beside them on a line with no container, which the next master job's container takes over (houseContainerLines),
 * so it counts once.
 */
export function keptCargo(
  before: readonly ContainerLine[],
  after: readonly ContainerLine[],
  items: readonly ItemCargo[],
  dimensions: readonly DimensionCargo[],
): { figures: Partial<StoredCargo>; lines: ContainerLine[]; into?: string } {
  const staying = new Set(after.map((l) => l.id));
  const gone = before.filter((l) => !staying.has(l.id));
  if (gone.length === 0) return { figures: {}, lines: [...after] };
  const text = (n: number) => String(Math.round(n * 10000) / 10000);
  const went = cargoTotals(gone, [], []);
  const shown = cargoTotals(before, items, dimensions);
  const left = cargoTotals(after, items, dimensions);
  const measured = cargoTotals([], [], dimensions);
  const lost = (key: keyof typeof went) => went[key] > 0 && text(left[key]) !== text(shown[key]);
  const packages = projectCargo(gone, [], []).typeOfPackages;
  const cargo = {
    packages: went.pcs ? text(went.pcs) : "",
    packageType: packages,
    grossWeight: went.grossWeight ? text(went.grossWeight) : "",
    volume: went.volume ? text(went.volume) : "",
  };
  const had = new Set(before.map((l) => l.id));
  const instead = after.find((l) => !had.has(l.id) && !num(l.packages) && !num(l.grossWeight) && !num(l.volume));
  // It says all that went, so nothing is left for the stored figures to say.
  if (instead) return { figures: {}, lines: after.map((l) => (l === instead ? { ...l, ...cargo } : l)), into: instead.id };
  const figures: Partial<StoredCargo> = {
    ...(lost("pcs") && !measured.pcs ? { pcs: text(shown.pcs) } : {}),
    ...(packages && !projectCargo(after, items, dimensions).typeOfPackages ? { typeOfPackages: packages } : {}),
    ...(lost("grossWeight") && !measured.grossWeight ? { totalWeightTons: text(shown.grossWeight / 1000) } : {}),
    ...(lost("volume") && !measured.volume ? { totalVolumeCbm: text(shown.volume) } : {}),
  };
  const covered = (["pcs", "grossWeight", "volume"] as const).some((key) => lost(key) && left[key] > 0);
  return { figures, lines: covered ? [...after, { ...newLine(), ...cargo }] : [...after] };
}

/** The load type whose containers come from the linked shipments instead of the master job. */
export const FULL_LOAD = "Full Load";

export interface HouseContainerRow {
  shipmentId: string;
  containerNumber: string;
  sealNumber: string;
  type: string;
}

/**
 * A Full Load master job's containers, read live from its houses: one line per
 * container number, assigned to every house that carries it. Seal and type come
 * from the first house that has them filled in. Rows without a number can't be
 * told apart, so they are left out.
 */
export function containersFromHouses(rows: HouseContainerRow[]): MasterContainer[] {
  const byNumber = new Map<string, MasterContainer>();
  for (const r of rows) {
    const key = normalizeContainerNumber(r.containerNumber);
    if (!key) continue;
    const line = byNumber.get(key);
    if (!line) {
      byNumber.set(key, { containerNumber: key, sealNumber: r.sealNumber, type: r.type, shipmentIds: [r.shipmentId] });
      continue;
    }
    if (!line.shipmentIds.includes(r.shipmentId)) line.shipmentIds.push(r.shipmentId);
    if (!line.sealNumber) line.sealNumber = r.sealNumber;
    if (!line.type) line.type = r.type;
  }
  return [...byNumber.values()];
}

/** Load Type is chosen once: it can be set while empty, never switched afterwards. */
export function isLoadTypeChange(current: string, next: string | undefined): boolean {
  return next !== undefined && current.trim() !== "" && next !== current;
}
