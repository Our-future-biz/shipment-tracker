import type { interfaces } from "@/lib/api/client";
import { dimensionTotals, num } from "@/lib/cargo";
import { DEPARTMENT_FIELDS } from "@/lib/shipmentEditRule";
import { fieldName, sameAsOnFile, SEAL_LABEL, sealContainers, sealsOf, containerNumbersOnFile, SHIPMENT_FIELD_MAP, type ExtractedField, type ShipmentPartyDetails } from "./extraction";

// What of a review this person may write, what the shipment will not show, and what a write came to: said as it
// is, never as the number of ticks.

// ─── What this person may write ────────────────────────────────────

/** Whether a field is one of the shipment's details, which only its own people and a manager change (lib/shipmentEditRule). */
export const isDetailLabel = (label: string): boolean => label !== "MRN Number" && !DEPARTMENT_FIELDS.has(SHIPMENT_FIELD_MAP[label] ?? "");

/** The review without the ticks of the details this person may not write, so what they may write still goes through. */
export const withoutDetails = (fields: ExtractedField[]): ExtractedField[] => fields.map((f) => (f.approved && isDetailLabel(f.column) ? { ...f, approved: false } : f));

// ─── What the shipment shows from its cargo lines ──────────────────

type CargoLines = Partial<Pick<interfaces.ShipmentItem, "cargoDimensions" | "cargoItems" | "containers">>;

/** Why a cargo value read will not show on the shipment: its container or cargo lines give it. "" when it will. */
export function shownFromLines(shipment: CargoLines, label: string): string {
  const totals = dimensionTotals(shipment.cargoDimensions ?? []);
  if (label === "Total Weight In Tons" && totals.kg > 0)
    return `Will not show: the shipment shows the ${Number(totals.kg.toFixed(2)).toLocaleString("en-US")} kg of its Cargo Details lines. Correct the weight there.`;
  if (label === "Total Volume In CBM" && totals.m3 > 0)
    return `Will not show: the shipment shows the ${Number(totals.m3.toFixed(3)).toLocaleString("en-US")} m³ of its Cargo Details lines. Correct the volume there.`;
  // Without a cargo line the read makes one of its own (withCargoLine), and that shows - unless the containers count the pieces.
  const items = shipment.cargoItems ?? [];
  const inContainers = (shipment.containers ?? []).reduce((sum, c) => sum + num(c.packages), 0);
  const pieces = inContainers || (items.length > 0 ? items.reduce((sum, i) => sum + num(i.pieces), 0) || totals.pcs : 0);
  if (label === "PCS" && pieces > 0) return `Will not show: the shipment shows the ${pieces.toLocaleString("en-US")} colli of its ${inContainers ? "containers" : "cargo lines"}. Correct them there.`;
  if ((label === "HS Code" && items.some((i) => i.hsCode.trim())) || (label === "Cargo Description" && items.some((i) => i.cargoDescription.trim())))
    return `Will not show: the shipment shows the ${label} of its cargo lines. Correct it there.`;
  return "";
}

/** The fields a shipment shows from its container and cargo lines while these have them. */
const FROM_LINES = new Set(["PCS", "Total Weight In Tons", "Total Volume In CBM", "HS Code", "Cargo Description", "Type Of Packages"]);

// ─── What a write came to ──────────────────────────────────────────

export interface WriteOutcome {
  /** The fields that show another value now. */
  written: string[];
  /** What went nowhere, or will not show, in sentences. */
  notes: string[];
}

interface Containers {
  before: readonly interfaces.ContainerLine[];
  after: readonly interfaces.ContainerLine[];
  /** The container numbers read, ticked or not: they pair the seals. */
  numbersRead?: string;
}

function containersOutcome(label: string, value: string, { before, after, numbersRead }: Containers): "written" | "same" | "unpaired" {
  if (label === "Container Number") return after.length > before.length ? "written" : "same";
  const sealsBefore = new Map(before.map((c) => [c.containerNumber.trim(), c.sealNumber]));
  if (after.some((c) => c.sealNumber && sealsBefore.get(c.containerNumber.trim()) !== c.sealNumber)) return "written";
  const targets = sealContainers(numbersRead, containerNumbersOnFile([...before]));
  const seals = sealsOf(targets, value);
  return seals && targets.every((n, i) => !seals[i] || sealsBefore.get(n) === seals[i]) ? "same" : "unpaired";
}

/**
 * What writing the approved `values` changed on a record: a field counts as written only when the record shows
 * another value than before. One it held already is named, and so is one it goes on showing from its cargo lines.
 */
export function writeOutcome(values: Record<string, string>, before: (label: string) => string, after: (label: string) => string, containers?: Containers): WriteOutcome {
  const written: string[] = [];
  const same: string[] = [];
  const notes: string[] = [];
  for (const [label, value] of Object.entries(values)) {
    if (containers && (label === "Container Number" || label === SEAL_LABEL)) {
      const outcome = containersOutcome(label, value, containers);
      if (outcome === "written") written.push(label);
      else if (outcome === "same") same.push(label);
      else notes.push(`${fieldName(label)} was not filed: there has to be one seal for each container.`);
      continue;
    }
    const [was, is] = [before(label), after(label)];
    if (sameAsOnFile(label, value, was)) same.push(label);
    else if (is !== was || !is) written.push(label);
    else if (FROM_LINES.has(label)) notes.push(`${fieldName(label)} does not show the ${value} read: it stays ${is}, from the shipment's container and cargo lines. Correct it there.`);
    else same.push(label);
  }
  if (same.length > 0) notes.push(`There already, nothing changed: ${same.map(fieldName).join(", ")}.`);
  return { written, notes };
}

// ─── What the server filled in of a party ──────────────────────────

/** A shipment's parties as a write may change them beside the names read. */
export type PartiesShown = ShipmentPartyDetails & { deliveryPhone?: string | null; deliveryNotes?: string | null };

const PARTIES = [
  { name: "Shipper", contact: "shipperContact", stop: "Pickup Address", parts: ["pickupAddress", "pickupPostcode", "pickupCountry"], hours: ["shipperOpeningFrom", "shipperOpeningTo"] },
  { name: "Consignee", contact: "consigneeContact", stop: "Delivery Address", parts: ["deliveryAddress", "deliveryPostcode", "deliveryCountry"], hours: ["consigneeOpeningFrom", "consigneeOpeningTo"] },
] as const;

/**
 * What a write of a read Shipper or Consignee changed beside the name: the Contact and the stop the server takes
 * from the Customer Database for a newly linked company, and the last consignee's delivery phone and notes it
 * takes off. `before` is null for a new shipment.
 */
export function partyFilled(before: PartiesShown | null, after: PartiesShown): string[] {
  const now = (key: keyof PartiesShown) => String(after[key] ?? "").trim();
  const was = (key: keyof PartiesShown) => String(before?.[key] ?? "").trim();
  const changed = (keys: readonly (keyof PartiesShown)[]) => keys.some((key) => now(key) !== was(key)) && keys.some(now);
  const filled = PARTIES.flatMap((p) => [
    ...(changed([p.contact]) ? [`${p.name}'s Contact ${now(p.contact)}`] : []),
    ...(changed(p.parts) ? [`${p.stop} ${p.parts.map(now).filter(Boolean).join(", ")}`] : []),
    ...(changed(p.hours) ? [`${p.name}'s opening hours ${p.hours.map(now).join("–")}`] : []),
  ]);
  const removed = (
    [
      ["deliveryPhone", "Delivery Phone"],
      ["deliveryNotes", "Delivery Notes"],
    ] as const
  ).flatMap(([key, name]) => (was(key) && !now(key) ? [name] : []));
  return [
    ...(filled.length > 0 ? [`Also filled in from the Customer Database: ${filled.join("; ")}. Check them.`] : []),
    ...(removed.length > 0 ? [`${removed.join(" and ")} of the consignee before ${removed.length === 1 && removed[0] === "Delivery Phone" ? "was" : "were"} taken off.`] : []),
  ];
}

// ─── What a customs document's reading leaves to the person ────────

/** The procedure and the office are not read, a T1's neither: said with what the shipment has. */
export const customsNotRead = (shipment: { customsProcedure?: string | null; customsOffice?: string | null }): string =>
  `Customs Procedure (now ${shipment.customsProcedure?.trim() || "empty"}) and Customs Office (now ${shipment.customsOffice?.trim() || "empty"}) are not read from a document, a T1 neither: set them on the shipment's Customs tab.`;
