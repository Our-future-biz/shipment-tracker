import type { controllers, interfaces } from "@/lib/api/client";
import { CURRENCIES } from "@/lib/enums";
import { extractContainerNumbers, normalizeContainerNumber } from "@/lib/container";
import { cleanMrn } from "@/lib/mrn";
import { CONTAINER_TYPES, PACK_TYPES } from "@/lib/cargo";
import { DROPDOWN_OPTIONS } from "@/lib/columnConfig";
import { fold } from "@/lib/fold";

export type Destination = "shipment" | "invoicing" | "quote" | "masterjob" | "customs" | "booking";
export type InputMode = "file" | "text";
export type Step = "upload" | "extracting" | "review" | "committed";
export type TargetMode = "existing" | "new";

export interface ExtractedField {
  column: string; // extracted label as emitted by the backend
  extractedValue: string;
  existingValue: string;
  hasConflict: boolean;
  approved: boolean;
  // Several files read together disagree on this field: every value read, with its files.
  choices?: { value: string; sources: string[] }[];
}

export interface InvoiceExtracted {
  /** With VAT: what the supplier is paid. */
  total_amount?: string;
  /** Without VAT: what the jobs bear. */
  total_net?: string;
  vat_amount?: string;
  currency?: string;
  vendor?: string;
  invoice_number?: string;
  invoice_date?: string;
  due_date?: string;
  description?: string;
  service_type?: string;
}

/** The fields of a request type that hold free text (a plain `string`), so any text can go in. */
type TextFields<T> = { [K in keyof T]-?: string extends NonNullable<T[K]> ? (NonNullable<T[K]> extends string ? K : never) : never }[keyof T];
type ShipmentTextField = TextFields<controllers.ShipmentUpdateRequest>;
type MasterJobTextField = TextFields<controllers.MasterJobUpdateRequest>;

// Extracted label → ShipmentUpdateRequest field name.
// Labels are the ones the backend emits (apps/api/services/extraction/lib/fields.ts).
export const SHIPMENT_FIELD_MAP: Record<string, ShipmentTextField> = {
  Shipper: "shipper",
  Consignee: "consignee",
  "Personal Reference": "personalReference",
  // "Container Number" is intentionally NOT mapped to a shipment field: container
  // numbers live in the `container` table, so extraction turns them into container
  // rows (see parseContainerNumbers / containerRowsFromNumbers) instead.
  "Booking Number": "bookingNumber",
  "Load Type": "loadType",
  "Shipping line / Coloader": "shippingLine",
  POL: "pol",
  POD: "pod",
  Destination: "destination",
  "HS Code": "hsCode",
  "Cargo Description": "cargoDescription",
  "House BoL Number": "houseBolNumber",
  "Master BoL Number": "masterBolNumber",
  "House BoL Type": "houseBolType",
  "Master BoL Type": "masterBolType",
  Vessel: "vessel",
  Voyage: "voyage",
  "CNTR count [1]": "containerCount1",
  "CNTR length [1]": "containerLength1",
  "CNTR type [1]": "containerType1",
  "CNTR count [2]": "containerCount2",
  "CNTR length [2]": "containerLength2",
  "CNTR type [2]": "containerType2",
  "CNTR count [3]": "containerCount3",
  "CNTR length [3]": "containerLength3",
  "CNTR type [3]": "containerType3",
  "CNTR count [4]": "containerCount4",
  "CNTR length [4]": "containerLength4",
  "CNTR type [4]": "containerType4",
  PCS: "pcs",
  "Type Of Packages": "typeOfPackages",
  "Total Weight In Tons": "totalWeightTons",
  "Total Volume In CBM": "totalVolumeCbm",
  "Cargo Origin": "cargoOrigin",
  "Country code": "countryCode",
  Origin: "origin",
  "Estimated Departure": "estimatedDeparture",
  "Estimated Arrival": "estimatedArrival",
  "Trade Direction": "tradeDirection",
  Agent: "agent",
  "Incoterms Origin": "incotermOrigin",
  "Incoterms Destination": "incotermDestination",
  "Commercial Invoice Value": "commercialInvoiceValue",
  "Freight Mode": "freightMode",
};

export const INVOICE_FIELD_LABELS: Record<string, string> = {
  total_amount: "Total Amount",
  vat_amount: "VAT",
  currency: "Currency",
  vendor: "Vendor",
  invoice_number: "Invoice Number",
  invoice_date: "Invoice Date",
  due_date: "Due Date",
  description: "Description",
  service_type: "Suggested Category",
};

// The review names the two ports in full, and the number of pieces COLLI (the app's term for it, owner's
// answer 22 Nov). The AI reads and returns them as "POL", "POD" and "PCS"
// (apps/api/services/extraction/lib/fields.ts), and those keys stay as they are.
const FIELD_NAMES = new Map([
  ["POL", "Port of Loading"],
  ["POD", "Port of Discharge"],
  ["PCS", "COLLI"],
]);

/** A field read from a document as the review shows it: the ports by their full names, PCS as COLLI, any other by its label. */
export const fieldName = (label: string): string => FIELD_NAMES.get(label) ?? label;

// The vision model still returns legacy codes (FCL/LCL/IMP/EXP). Translate them
// into the English dropdown values used across the app, and derive Freight Mode
// when the extracted data implies a transport mode but the model left it blank.
export function normalizeExtracted(raw: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = { ...raw };

  // One list for every document, so the same seals read the same; none at all is no seal read.
  if (out[SEAL_LABEL] !== undefined) {
    const seals = out[SEAL_LABEL].split(/[,;\n]/).map((v) => v.trim());
    if (seals.some(Boolean)) out[SEAL_LABEL] = seals.join(", ");
    else delete out[SEAL_LABEL];
  }

  const lt = (out["Load Type"] || "").trim().toUpperCase();
  // Documents also write "FCL/FCL", "LCL/FCL" (origin/destination); the origin side decides.
  if (lt.startsWith("FCL")) out["Load Type"] = "Full Load";
  else if (lt.startsWith("LCL")) out["Load Type"] = "Consolidation";

  const td = (out["Trade Direction"] || "").trim().toUpperCase();
  if (td === "IMP" || td === "IMPORT") out["Trade Direction"] = "Import";
  else if (td === "EXP" || td === "EXPORT") out["Trade Direction"] = "Export";

  if (out["Type Of Packages"]) out["Type Of Packages"] = normalizePackageType(out["Type Of Packages"]);

  // "40HC" + "DRY" → the app's Container's Length "40" and Type "HC".
  for (const i of [1, 2, 3, 4]) {
    const type = containerTypeFrom(out[`CNTR length [${i}]`] ?? "", out[`CNTR type [${i}]`] ?? "");
    if (!type) continue;
    const [size, kind] = type.split(" ");
    out[`CNTR length [${i}]`] = size!.replace("'", "");
    out[`CNTR type [${i}]`] = kind!;
  }

  if (!out["Freight Mode"]) {
    const hasVessel = !!out["Vessel"];
    const hasContainer = !!(out["Container Number"] || out["CNTR count [1]"] || out["CNTR length [1]"]);
    if (hasVessel || hasContainer) out["Freight Mode"] = "Sea Freight";
  }

  // The review shows the seals right under their containers, whatever order they were read in.
  return out[SEAL_LABEL] && out["Container Number"] ? withSeal(out, out[SEAL_LABEL]) : out;
}

// A document's "Container Number" field can hold several numbers and use spaces or
// hyphens ("MSMU 272727-7"). Strip separators and pull out each canonical
// 4-letter+7-digit number so they're stored uniformly (e.g. → "MSMU2727277").
export function parseContainerNumbers(raw?: string): string[] {
  return extractContainerNumbers(raw);
}

// A part of a container field meant as a container number but misread or mistyped ("MSKU9O55139").
const looksLikeContainer = (part: string) => /^[A-Z]{3}[A-Z0-9]{7,9}$/.test(part);
// The start of a container number with digits missing: every owner code ends in U, J or Z ("MSKU12345").
const isCutContainer = (part: string) => /^[A-Z]{3}[UJZ](?=[A-Z]*\d)[A-Z0-9]{1,8}$/.test(part);

/**
 * What of a container field is meant as a container number and is none (a digit missing, misread or too many):
 * parseContainerNumbers leaves it out, so it has to be said. A size, a seal, a weight or a mark beside a whole number is
 * no such part; digits alone or after one to three letters are one only where the field holds no whole number.
 */
export function incompleteContainers(raw?: string): string[] {
  const holdsWhole = parseContainerNumbers(raw).length > 0;
  return (raw ?? "").split(/[,;\n]+/).flatMap((entry) =>
    entry.split("/").flatMap((text, _i, sides) => {
      const part = normalizeContainerNumber(text);
      if (/[A-Z]{4}[\s.-]*\d{8,}/i.test(text)) return [part];
      const beside = part.split(/[A-Z]{4}[0-9]{7}/);
      if (beside.length > 1) return beside.filter(isCutContainer);
      if (holdsWhole && /^[A-Z]{0,3}\d+$/.test(part)) return [];
      const bareDigits = sides.length === 1 && /^[A-Z]{0,4}\d{5,}$/.test(part) && !part.startsWith("SEAL");
      return looksLikeContainer(part) || isCutContainer(part) || bareDigits ? [part] : [];
    }),
  );
}

// Build container rows from parsed numbers and their seals, when read (type/weight/etc. are filled
// in later in the Container Details tab). A number the document names twice is one container: the
// server refuses it listed twice.
export function containerRowsFromNumbers(numbers: string[], seals: string[] = []): interfaces.ContainerLine[] {
  const rows = numbers.map((containerNumber, i) => ({
    containerNumber,
    sealNumber: seals[i] ?? "",
    type: "",
    teu: "",
    packages: "",
    packageType: "",
    grossWeight: "",
    volume: "",
  }));
  return rows.filter((r, i) => numbers.indexOf(r.containerNumber) === i);
}

/** The detail holding what was read for each container's seal. */
export const SEAL_LABEL = "Seal Number";

/**
 * The seal of each of these containers, in their order ("" where a container has none). Seals are
 * written one per container, so only a list as long as the containers can be paired; any other is
 * null, because a seal on the wrong container is worse than none. A container with several seals has
 * them as one value ("S1 / S2"), so a list of two for one container doesn't pair either.
 */
export function sealsOf(numbers: string[], raw?: string): string[] | null {
  const seals = (raw ?? "").split(/[,;\n]/).map((s) => s.trim());
  return numbers.length > 0 && seals.length === numbers.length ? seals : null;
}

/**
 * The container numbers of a shipment's rows, in their order, leaving out a row with no number yet:
 * the review, the containers written and the seals on file all pair seals with this one list.
 */
export function containerNumbersOnFile(existing: readonly interfaces.ContainerLine[]): string[] {
  return existing.map((c) => c.containerNumber.trim()).filter(Boolean);
}

/** The containers a read seal belongs to: the ones read, or those on file when the document names none. */
export function sealContainers(readNumbers: string | undefined, onFile: string[] = []): string[] {
  const read = parseContainerNumbers(readNumbers);
  return read.length > 0 ? read : onFile;
}

/**
 * What the review says about a read seal, when more than its value is needed. `byRowOrder`: the
 * document names no container, so the seals go on the shipment's containers in the order of its rows -
 * which nothing on the document confirms, so with more than one container it is a warning to check.
 */
export function sealNote(numbers: string[], raw: string, { byRowOrder = false } = {}): { text: string; warn: boolean } | null {
  if (numbers.length === 0) return { text: "No container to file it on: add the container number", warn: true };
  const seals = sealsOf(numbers, raw);
  if (!seals) {
    return numbers.length === 1
      ? { text: "One container: not filed until there is one seal for it (several seals on it separated by /)", warn: true }
      : { text: `${numbers.length} containers: not filed until there is one seal for each, separated by commas`, warn: true };
  }
  const pairs = numbers.map((n, i) => `${n}: ${seals[i] || "no seal"}`).join(" · ");
  if (byRowOrder && numbers.length > 1) {
    return { text: `The document names no container: paired with the shipment's containers in their order. Check: ${pairs}`, warn: true };
  }
  if (numbers.length === 1) return byRowOrder ? { text: `Goes on the shipment's container ${numbers[0]}`, warn: false } : null;
  return { text: pairs, warn: false };
}

/**
 * A shipment's containers after a reading: the ones read and not on file are added when
 * addNumbers is given, and each container named gets the seal ticked for it. A container on file
 * keeps its other details, and its seal unless one was read for it.
 */
export function containersAfterReading(
  existing: interfaces.ContainerLine[],
  read: { numbers?: string; addNumbers: boolean; seals?: string },
): interfaces.ContainerLine[] {
  const known = containerNumbersOnFile(existing);
  const targets = sealContainers(read.numbers, known);
  const seals = sealsOf(targets, read.seals) ?? [];
  const sealFor = (number: string) => (number.trim() ? (seals[targets.indexOf(number.trim())] ?? "") : "");
  const kept = existing.map((c) => (sealFor(c.containerNumber) ? { ...c, sealNumber: sealFor(c.containerNumber) } : c));
  if (!read.addNumbers) return kept;
  const added = parseContainerNumbers(read.numbers).filter((n) => !known.includes(n));
  return [...kept, ...containerRowsFromNumbers(added, added.map(sealFor))];
}

/**
 * The seals on file beside the ones read for the same containers, for the review's Existing Value: the ones the
 * reading would change. When it changes none and every container has its seal, they are the ones read, as read.
 */
export function sealsOnFileBeside(existing: interfaces.ContainerLine[], readNumbers: string | undefined, raw: string): string {
  const targets = sealContainers(readNumbers, containerNumbersOnFile(existing));
  const seals = sealsOf(targets, raw) ?? [];
  const onFile = targets.map((n) => existing.find((c) => c.containerNumber.trim() === n)?.sealNumber ?? "");
  const differing = onFile.filter((seal, i) => !!seal && !!seals[i] && seal !== seals[i]);
  if (differing.length > 0) return differing.join(", ");
  return seals.some(Boolean) && seals.every((seal, i) => seal === onFile[i]) ? raw.trim() : "";
}

/** A record with this seal, right after its container numbers. */
function withSeal(record: Record<string, string>, seal: string): Record<string, string> {
  const entries = Object.entries(record).filter(([label]) => label !== SEAL_LABEL);
  entries.splice(entries.findIndex(([label]) => label === "Container Number") + 1, 0, [SEAL_LABEL, seal]);
  return Object.fromEntries(entries);
}

/**
 * A House B/L that prints no seal takes the Master B/L's for the same containers: it is the same
 * box, and on a Full Load the master job reads its containers from the shipments.
 */
export function withMblSeals(house: Record<string, string>, mbl: Record<string, string> | null | undefined): Record<string, string> {
  if (!mbl || house[SEAL_LABEL]) return house;
  const numbers = parseContainerNumbers(house["Container Number"]);
  const mblNumbers = parseContainerNumbers(mbl["Container Number"]);
  const mblSeals = sealsOf(mblNumbers, mbl[SEAL_LABEL]);
  if (!mblSeals) return house;
  const seals = numbers.map((n) => mblSeals[mblNumbers.indexOf(n)] ?? "");
  return seals.some(Boolean) ? withSeal(house, seals.join(", ")) : house;
}

// Map approved {label: value} pairs to a ShipmentUpdateRequest, dropping unknown
// labels and empty values.
export function toShipmentUpdate(labelValues: Record<string, string>): controllers.ShipmentUpdateRequest {
  const out: controllers.ShipmentUpdateRequest = {};
  for (const [label, value] of Object.entries(labelValues)) {
    const apiField = SHIPMENT_FIELD_MAP[label];
    if (apiField && value) out[apiField] = value;
  }
  return out;
}

// ─── Shipper / consignee read off a document → Customer Database link ──

/** A Customer Database customer a name read off a document may be. */
export interface CustomerRef {
  id: string;
  companyName: string;
}

/** Shipper and consignee names with their Customer Database links, as a shipment or master job keeps them. */
export interface PartyLinksHolder {
  shipper?: string | null;
  shipperId?: string | null;
  consignee?: string | null;
  consigneeId?: string | null;
}

type DocumentParty = "shipper" | "consignee";
const PARTY_LINKS = [
  ["shipper", "shipperId"],
  ["consignee", "consigneeId"],
] as const;

const companyKey = (name: string) => fold(name).replace(/\s+/g, " ").trim();

/** The same company name, case, diacritics and spacing aside. */
export const sameCompany = (a: string, b: string): boolean => !!companyKey(a) && companyKey(a) === companyKey(b);

/** The one customer among `found` whose company name `name` is exactly (case, diacritics and spacing aside), else null. */
export function customerNamed(name: string, found: readonly CustomerRef[]): CustomerRef | null {
  const same = found.filter((c) => sameCompany(c.companyName, name));
  return same.length === 1 ? same[0]! : null;
}

/** Whether a party name written to `current` is the name of the customer that party is linked to already. */
export function keepsPartyLink(party: DocumentParty, name: string | undefined, current: PartyLinksHolder | undefined): boolean {
  const idKey = party === "shipper" ? "shipperId" : "consigneeId";
  return !!name && !!current?.[idKey] && sameCompany(name, current[party] ?? "");
}

/**
 * The Customer Database links that go with shipper and consignee names read off a document
 * (`written`), on a record holding `current` (none for a new one). The name of the customer the
 * party is linked to keeps the link (the server writes that customer's own name); a name that is
 * a customer's (`matched`) links to that customer; any other name unlinks the party, so a rename
 * of the customer it was linked to never overwrites what the document says.
 */
export function partyLinks(
  written: { shipper?: string; consignee?: string },
  current: PartyLinksHolder | undefined,
  matched: Partial<Record<DocumentParty, CustomerRef | null>>,
): { shipperId?: string | null; consigneeId?: string | null } {
  const out: { shipperId?: string | null; consigneeId?: string | null } = {};
  for (const [party, idKey] of PARTY_LINKS) {
    const name = written[party]?.trim();
    if (!name) continue;
    const linkedId = current?.[idKey] || null;
    const match = matched[party];
    if (linkedId && keepsPartyLink(party, name, current)) out[idKey] = linkedId;
    else if (match) out[idKey] = match.id;
    else if (linkedId) out[idKey] = null;
  }
  return out;
}

// A shipment party's stop and Contact. Any part of a stop sent stops the server filling it, so the
// address is enough when there is one (the other parts are not checked again).
const PARTY_DETAILS = [
  {
    idKey: "shipperId",
    address: "pickupAddress",
    stop: ["pickupSiteId", "pickupPostcode", "pickupCountry", "shipperOpeningFrom", "shipperOpeningTo"],
    contact: "shipperContact",
    contactId: "shipperContactId",
  },
  {
    idKey: "consigneeId",
    address: "deliveryAddress",
    stop: ["deliverySiteId", "deliveryPostcode", "deliveryCountry", "consigneeOpeningFrom", "consigneeOpeningTo"],
    contact: "consigneeContact",
    contactId: "consigneeContactId",
  },
] as const;
type PartyDetail = (typeof PARTY_DETAILS)[number];
type PartyDetailKey = PartyDetail["address"] | PartyDetail["stop"][number] | PartyDetail["contact"] | PartyDetail["contactId"];

/** A shipment's shipper and consignee with their stops and Contacts, as a shipment item holds them. */
export type ShipmentPartyDetails = PartyLinksHolder & Partial<Record<PartyDetailKey, string | null>>;

/**
 * What a document's party links (`links`, see partyLinks) must carry so the shipment keeps the stop
 * and Contact it holds (`current`): the server fills both from a newly linked customer and clears a
 * Contact linked to the customer a party leaves, and a document says nothing about either. A stop
 * goes back as it is (its address alone when it has one), the Contact as text with no id (linked
 * again when the new customer has a contact of that name, kept as typed otherwise). An empty stop
 * or Contact is left to the server to fill.
 */
export function keptPartyDetails(
  links: { shipperId?: string | null; consigneeId?: string | null },
  current: ShipmentPartyDetails | undefined,
): Partial<controllers.ShipmentUpdateRequest> {
  if (!current) return {};
  const out: Partial<Record<PartyDetailKey, string | null>> = {};
  const filled = (key: PartyDetailKey) => !!String(current[key] ?? "").trim();
  for (const party of PARTY_DETAILS) {
    if (!(party.idKey in links)) continue;
    const id = links[party.idKey] || null;
    if (id === (current[party.idKey] || null)) continue;
    // Only a new link fills the stop; an unlinked party leaves it alone.
    if (id) {
      const keys = filled(party.address) ? [party.address] : party.stop.filter(filled);
      for (const key of keys) out[key] = current[key] ?? null;
    }
    if (filled(party.contact)) {
      out[party.contact] = current[party.contact]!;
      out[party.contactId] = null;
    }
  }
  return out as Partial<controllers.ShipmentUpdateRequest>;
}

/**
 * The currency an invoice was read in, as its code ("pln" is PLN), or "" when none was read or it is no
 * three-letter code ("€", "Kč"). It is never guessed: a PLN invoice posted as CZK is a wrong cost, so
 * without a code the user chooses the currency.
 */
export function readCurrency(raw?: string): string {
  const c = (raw ?? "").trim().toUpperCase();
  return /^[A-Z]{3}$/.test(c) ? c : "";
}

/** Why the currency read can't be posted as it is, for the user to choose one; null when it can. */
export function currencyProblem(raw?: string): string | null {
  if (readCurrency(raw)) return null;
  const read = (raw ?? "").trim();
  return read ? `"${read}" is no currency code: choose the currency.` : "No currency was read: choose the currency.";
}

/** The currencies offered: the usual ones, and the one read or chosen when it is another (PLN). */
export const currencyOptions = (own: string) => [...new Set([...CURRENCIES, own].filter(Boolean))].map((c) => ({ value: c, label: c }));

// No job number and no Created By: the server gives the next job number when it stores the
// shipment, and stamps who created it. No Trade Direction or status either: a direction read from
// the document is written next, and the server then starts the status on that direction's side;
// with none read both stay blank for a person to set. Handled By is whoever creates it (`email`; a
// person is kept by e-mail, in lower case), as New Shipment has it.
// `freightMode`: as read; "" when the document does not show how the cargo travels, for a person to set.
export function baseCreatePayload(email: string | undefined, freightMode: string): controllers.ShipmentCreateRequest {
  return {
    personInCharge: (email ?? "").trim().toLowerCase(),
    tradeDirection: "",
    freightMode,
    department: "Operation Department",
    status: "",
    customsStatus: "Waiting For Commercial Paperwork",
  };
}

// ─── A value read beside the one on file ───────────────────────────

/** The labels whose value is stored as a date: a shipment's, a master job's and a booking's. */
export const DATE_LABELS: ReadonlySet<string> = new Set(["Estimated Departure", "Estimated Arrival", "ETS", "ETA", "Cargo Closing", "VGM Closing", "SI Closing"]);

/**
 * A weight or volume as typed ("8,45", "10.8", "1 250.5") as a plain decimal, or null when it is no clear
 * number: a lone comma before three digits ("1,250") could be either 1.25 or 1250, so it is not guessed.
 */
export function plainFigure(text: string): string | null {
  const s = text.replace(/[\s\u00a0\u202f]/g, "");
  if (/^-?\d+([.]\d+)?$/.test(s)) return s;
  if (/^-?\d+,\d+$/.test(s) && !/^-?[1-9]\d{0,2},\d{3}$/.test(s)) return s.replace(",", ".");
  if (/^-?\d{1,3}(,\d{3})+\.\d+$/.test(s)) return s.replace(/,/g, "");
  return null;
}

// One value in the form it is stored, so the same value written two ways compares as one.
function comparable(label: string, value: string): string {
  const text = value.trim();
  if (label === "MRN Number") return cleanMrn(text);
  if (label === "Total Weight In Tons" || label === "Total Volume In CBM") {
    // An unclear figure ("1,250") stays as it is read: the write asks for it to be corrected, so it is the same as none.
    const figure = plainFigure(text);
    return figure === null ? text : String(Number(Number(figure).toFixed(4)));
  }
  if (label === "PCS") return text.replace(/[^\d.]/g, "") || text;
  if (label === "HS Code") return text.replace(/\D/g, "") || text;
  if (!DATE_LABELS.has(label) || (isClosing(label) && closingHourUnclear(text))) return text;
  const day = toIsoDate(text);
  return day ? closingText(day, isClosing(label) ? closingHour(text) : "") : text;
}

/** Whether the record holds the value read already ("12.5" and "12.500" are one weight); containers: every one read is on file. */
export function sameAsOnFile(label: string, read: string, onFile: string): boolean {
  if (!read.trim() || !onFile.trim()) return false;
  if (label !== "Container Number") return comparable(label, read) === comparable(label, onFile);
  const known = parseContainerNumbers(onFile);
  return incompleteContainers(read).length === 0 && parseContainerNumbers(read).every((n) => known.includes(n));
}

/** Whether writing the value read would replace another one on file. Containers are only ever added, so they never clash. */
export const conflictsWithFile = (label: string, read: string, onFile: string): boolean =>
  onFile !== "" && label !== "Container Number" && !sameAsOnFile(label, read, onFile);

// A B/L number as two are compared (as the server's billOfLadingKey): letters, also with an accent, and digits, upper case.
export const bolKey = (ref: string | null | undefined) => (ref ?? "").toUpperCase().replace(/[^A-Z0-9À-ÖØ-öø-ɏ]/g, "");

/**
 * Whether the master job has this Master B/L or booking already, only written another way ("TOLXSHA16001" for
 * "tolx-sha 16001"): no other value, and the master job's writing of it stays (MJ31-3371).
 */
export const writtenOtherwise = (label: string, read: string, onFile: string): boolean =>
  (label === "Master BoL Number" || label === "Booking Number") && read.trim() !== onFile.trim() && !!bolKey(read) && bolKey(read) === bolKey(onFile);

// Build the review field list for the shipment destination, detecting conflicts
// against a lookup of existing values keyed by extracted label.
export function buildFields(
  normalized: Record<string, string>,
  existingFor: (label: string) => string,
): ExtractedField[] {
  return Object.entries(normalized).map(([column, extractedValue]) => {
    const existingValue = existingFor(column);
    const hasConflict = conflictsWithFile(column, extractedValue, existingValue);
    return { column, extractedValue, existingValue, hasConflict, approved: !hasConflict };
  });
}

// How documents write the package types of the app's list (PACK_TYPES).
const PACKAGE_SYNONYMS: Array<[RegExp, string]> = [
  [/\b(PALLET|PALLETS|PLT|PLTS|PAL|PALS|SKID|SKIDS)\b/, "Pallet(s)"],
  [/\b(CARTON|CARTONS|CTN|CTNS|CARTOON|CARTOONS)\b/, "Cartons"],
  [/\b(WOODEN BOX|WOODEN BOXES|WOODEN CASE|WOODEN CASES|CRATE|CRATES|WDN|CASE|CASES)\b/, "Wooden boxes"],
  [/\b(BOX|BOXES|BX|BXS)\b/, "Boxes"],
  [/\b(DRUM|DRUMS|DRM|DRMS|BARREL|BARRELS)\b/, "Drums"],
  [/\b(COLLI|COLLO|PKG|PKGS|PACKAGE|PACKAGES|PIECE|PIECES|PCS)\b/, "Colli"],
];

/**
 * The extracted "Type Of Packages" matched to the app's package types:
 * "8 PLTS" → "Pallet(s)", "CRATES" → "Wooden boxes". Several types become a
 * comma-separated list; anything unknown stays as written so the user can fix
 * it before approving.
 */
export function normalizePackageType(raw: string): string {
  const text = raw.trim();
  if (!text) return "";
  const exact = PACK_TYPES.find((t) => t.toLowerCase() === text.toLowerCase());
  if (exact) return exact;
  const upper = text.toUpperCase();
  const found = PACKAGE_SYNONYMS.filter(([re]) => re.test(upper)).map(([, type]) => type);
  // "Wooden boxes" also matches the plain "box" rule; keep only the more specific one.
  const types = [...new Set(found)].filter((t) => !(t === "Boxes" && found.includes("Wooden boxes")));
  return types.length > 0 ? types.join(", ") : text;
}

/**
 * Writes an approved package type onto the shipment and onto every container
 * and cargo line it is being saved with: the shipment's Type Of Packages is
 * read from those lines whenever it has any, so they must carry it too.
 */
export function withPackageType(
  data: controllers.ShipmentUpdateRequest,
  packageType: string | undefined,
  cargoItems: interfaces.CargoItemLine[] = [],
): controllers.ShipmentUpdateRequest {
  if (!packageType) return data;
  const out = { ...data, typeOfPackages: packageType };
  if (out.containers?.length) out.containers = out.containers.map((c) => ({ ...c, packageType }));
  const items = out.cargoItems?.length ? out.cargoItems : cargoItems;
  if (items.length > 0) out.cargoItems = items.map((i) => ({ ...i, packageType }));
  return out;
}

// ─── Booking confirmation → master job ─────────────────────────────

/** Booking confirmation labels (apps/api/services/extraction/lib/fields.ts) and the master-job field each fills. */
export const BOOKING_TO_MASTER_JOB: Record<string, MasterJobTextField & keyof interfaces.MasterJobItem> = {
  "Booking Number": "bookingNumber",
  Equipment: "equipment",
  Vessel: "vessel",
  Voyage: "voyage",
  POL: "pol",
  POD: "pod",
  "MBL Number": "masterBolNumber",
  ETS: "estimatedDeparture",
  ETA: "estimatedArrival",
  "Cargo Closing": "closingDate",
  "VGM Closing": "vgmClosing",
  "SI Closing": "siClosing",
  "Release Reference": "releaseReference",
  "Release Depot": "releaseDepot",
  "Redelivery Reference": "redeliveryReference",
  "Redelivery Depot": "redeliveryDepot",
};

/** The closings, each with its hour in a field of its own on the master job. */
const CLOSING_TIMES: Record<string, "closingTime" | "vgmClosingTime" | "siClosingTime"> = {
  "Cargo Closing": "closingTime",
  "VGM Closing": "vgmClosingTime",
  "SI Closing": "siClosingTime",
};

export const isClosing = (label: string): boolean => label in CLOSING_TIMES;

/** The hour written after a closing's date ("2026-11-20 12:00") as "HH:MM"; "" when none is. */
export function closingHour(value: string): string {
  const m = /\s(\d{1,2}):(\d{2})(?!\d)/.exec(value);
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? `${m[1]!.padStart(2, "0")}:${m[2]}` : "";
}

/** Whether something is written after a closing's date that is no clear hour ("14.30", "2:00 pm", "25:00", "noon"). */
export function closingHourUnclear(value: string): boolean {
  const after = /^(?:\d{4}-\d{1,2}-\d{1,2}|.*?\d{4}(?!\d))(.*)$/.exec(value.trim())?.[1]?.trim() ?? "";
  return /\d|noon|midday|midnight/i.test(after) && (!closingHour(` ${after}`) || /\d\s*[ap]\.?m/i.test(after));
}

/** The date and hour of a closing on the master job as one text, as the review shows it. */
const closingText = (day: string, hour: string | null | undefined) => [day, day && hour].filter(Boolean).join(" ");

/** The master job's current value for a booking label, to show conflicts in the review. */
export function bookingExistingValue(masterJob: interfaces.MasterJobItem | undefined, label: string): string {
  return masterJobValue(masterJob, BOOKING_TO_MASTER_JOB[label], label);
}

/** The master job's current value for a Master B/L label, to show what filing it would replace. */
export function mblExistingValue(masterJob: interfaces.MasterJobItem | undefined, label: string): string {
  return masterJobValue(masterJob, MBL_TO_MASTER_JOB[label], label);
}

function masterJobValue(masterJob: interfaces.MasterJobItem | undefined, field: (MasterJobTextField & keyof interfaces.MasterJobItem) | undefined, label: string): string {
  if (!masterJob || !field) return "";
  const value = masterJob[field];
  if (typeof value !== "string") return "";
  const time = CLOSING_TIMES[label];
  return time ? closingText(value, masterJob[time]) : value;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Whether day and month could be swapped ("05/04/2027"): with dots it is day.month, with slashes or dashes it may be either. */
export function ambiguousDay(value: string): boolean {
  const m = /^(\d{1,2})[/-](\d{1,2})[/-]\d{4}(?!\d)/.exec(value.trim());
  return !!m && Number(m[1]) <= 12 && Number(m[2]) <= 12 && Number(m[1]) !== Number(m[2]);
}

/**
 * A date as read off a document — "2026-11-20", "20.11.2026", "20/11/2026", "20-NOV-2026",
 * "20 Nov 2026" (day first) — as "YYYY-MM-DD"; "" when it isn't a full date (e.g. no year) or could be two (ambiguousDay).
 */
export function toIsoDate(value: string): string {
  const s = value.trim();
  if (ambiguousDay(s)) return "";
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  // A time after the date ("20.11.2026 12:00", common on closings) is ignored.
  const dmy = s.match(/^(\d{1,2})[./\-\s]+(\d{1,2}|[A-Za-z]{3,})[./\-\s,]+(\d{4})(?:[\sT,].*)?$/);
  let y: number, m: number, d: number;
  if (iso) [y, m, d] = [+iso[1]!, +iso[2]!, +iso[3]!];
  else if (dmy) {
    const month = /^\d+$/.test(dmy[2]!) ? +dmy[2]! : MONTHS.indexOf(dmy[2]!.slice(0, 3).toLowerCase()) + 1;
    [y, m, d] = [+dmy[3]!, month, +dmy[1]!];
  } else return "";
  const date = new Date(Date.UTC(y, m - 1, d));
  if (m < 1 || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return "";
  // A year misread or mistyped (0027) is no date of a shipment.
  if (y < 2000 || y > 2100) return "";
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** The master-job update for the approved booking values, dates as "YYYY-MM-DD". */
export function bookingToMasterJobUpdate(approved: Record<string, string>): Omit<controllers.MasterJobUpdateRequest, "expected"> {
  const out: Omit<controllers.MasterJobUpdateRequest, "expected"> = {};
  for (const [label, field] of Object.entries(BOOKING_TO_MASTER_JOB)) {
    const value = (approved[label] ?? "").trim();
    if (!value) continue;
    out[field] = DATE_LABELS.has(label) ? toIsoDate(value) : value;
    // An hour of an earlier closing never stays beside a new date.
    const time = CLOSING_TIMES[label];
    if (time) out[time] = closingHour(value);
  }
  return out;
}

/**
 * Folds a booking's CNTR count/length/type groups into one Equipment value, the form the
 * master job keeps: "2 x 40' HC, 1 x 20' GP". Groups that don't make a known type stay as read.
 */
export function withBookingEquipment(extracted: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  const parts: string[] = [];
  for (const [label, value] of Object.entries(extracted)) {
    if (!/^CNTR (count|length|type) \[\d\]$/.test(label)) out[label] = value;
  }
  for (const i of [1, 2, 3, 4]) {
    const length = extracted[`CNTR length [${i}]`] ?? "";
    const kind = extracted[`CNTR type [${i}]`] ?? "";
    const count = (extracted[`CNTR count [${i}]`] ?? "").trim();
    const type = containerTypeFrom(length, kind) || [length, kind].filter(Boolean).join(" ");
    if (type) parts.push(count ? `${count} x ${type}` : type);
  }
  if (parts.length > 0) out.Equipment = parts.join(", ");
  return out;
}

// ─── MBL shared info → master job ──────────────────────────────────

/** MBL detail labels and the master-job field each one is filed to. */
export const MBL_TO_MASTER_JOB: Record<string, MasterJobTextField & keyof interfaces.MasterJobItem> = {
  "Booking Number": "bookingNumber",
  "Shipping line / Coloader": "shippingLine",
  "Load Type": "loadType",
  "Trade Direction": "tradeDirection",
  "Freight Mode": "freightMode",
  "Incoterms Origin": "incotermOrigin",
  "Incoterms Destination": "incotermDestination",
  "Master BoL Number": "masterBolNumber",
  "Master BoL Type": "masterBolType",
  Shipper: "shipper",
  Consignee: "consignee",
  POL: "pol",
  POD: "pod",
  Destination: "destination",
  "Estimated Departure": "estimatedDeparture",
  "Estimated Arrival": "estimatedArrival",
  Vessel: "vessel",
  Voyage: "voyage",
  // As from a booking confirmation, when the B/L states them.
  "Cargo Closing": "closingDate",
  "VGM Closing": "vgmClosing",
  "SI Closing": "siClosing",
  "Release Reference": "releaseReference",
  "Release Depot": "releaseDepot",
  "Redelivery Reference": "redeliveryReference",
  "Redelivery Depot": "redeliveryDepot",
  PCS: "pcs",
  "Type Of Packages": "typeOfPackages",
  "Total Weight In Tons": "totalWeightTons",
  "Total Volume In CBM": "totalVolumeCbm",
};

/** The MBL detail whose tick files its containers to the master job. */
export const MBL_CONTAINERS_LABEL = "Container Number";

/** The containers' seals, in the order of their numbers: filed with the containers. Their tick is only for replacing others on file. */
export const MBL_SEALS_LABEL = SEAL_LABEL;

/** CNTR count/length/type rows only describe the containers; they have no tick of their own. */
export const isMblContainerDetail = (label: string) => /^CNTR (count|length|type) \[\d\]$/.test(label);

/** A container type in the app's dictionary from a document's length and kind: 40 + HQ → "40' HC". */
export function containerTypeFrom(length: string, kind: string): string {
  const size = (length.match(/20|40|45/) ?? [""])[0];
  if (!size) return "";
  // A reefer stays a reefer whatever the length says; a 40' one is the high-cube reefer (HRF), as
  // there is no standard-height 40' reefer.
  const reefer = /^(RF|REEFER|RE|HR|RH|HRF)$/.test(kind.trim().toUpperCase());
  // Documents often put the high cube in the length ("40HC") and the kind as "DRY".
  const k = /HC|HQ|HIGH ?CUBE/i.test(length) ? "HC" : kind.trim().toUpperCase();
  const mapped =
    size === "45" ? "HQ"
    : reefer ? (size === "40" ? "HRF" : "RF")
    : /^(HQ|HC|HIGH ?CUBE)/.test(k) ? "HC"
    : /^(DC|GP|DV|DRY|ST|STD|GENERAL)/.test(k) || !k ? "DC"
    : /^(OT|OPEN ?TOP)/.test(k) ? "OT"
    : /^(FR|FLAT ?RACK)/.test(k) ? "FR"
    : k;
  const type = `${size}' ${mapped}`;
  return (CONTAINER_TYPES as readonly string[]).includes(type) ? type : "";
}

/**
 * The containers named on the MBL, ready for the master job's Containers list.
 * The type is filled in only when it is unambiguous: a single CNTR group, or as
 * many groups as there are container numbers.
 */
export function mblContainers(info: Record<string, string>): interfaces.MasterJobContainerLine[] {
  const numbers = parseContainerNumbers(info[MBL_CONTAINERS_LABEL]);
  // One seal per container, in the same order ("" where a container has none).
  const seals = sealsOf(numbers, info[MBL_SEALS_LABEL]) ?? [];
  const groups = [1, 2, 3, 4]
    .map((i) => containerTypeFrom(info[`CNTR length [${i}]`] ?? "", info[`CNTR type [${i}]`] ?? ""))
    .filter(Boolean);
  return numbers.map((containerNumber, i) => ({
    containerNumber,
    sealNumber: seals[i] ?? "",
    type: groups.length === 1 ? groups[0]! : groups.length === numbers.length ? groups[i]! : "",
    shipmentIds: [],
  }));
}

type Sealed = Pick<interfaces.MasterJobContainerLine, "containerNumber" | "sealNumber">;

/** A container whose seal on file is another one than the one read. */
export interface SealClash {
  containerNumber: string;
  read: string;
  onFile: string;
}

/**
 * The containers with the seals read put on them. A container with another seal keeps it (`kept`) unless that one is
 * among `replace`, the clashes the user saw and ticked: a seal changed since the review is not written over unseen.
 */
export function withSealsRead<T extends Sealed>(containers: readonly T[], read: readonly Sealed[], replace: readonly SealClash[]): { containers: T[]; sealed: number; kept: SealClash[] } {
  const sealOf = new Map(read.map((c) => [c.containerNumber, c.sealNumber]));
  const kept: SealClash[] = [];
  let sealed = 0;
  const lines = containers.map((c) => {
    const containerNumber = parseContainerNumbers(c.containerNumber)[0] ?? "";
    const seal = sealOf.get(containerNumber);
    const onFile = c.sealNumber.trim();
    if (!seal || seal === onFile) return c;
    if (onFile && !replace.some((r) => r.containerNumber === containerNumber && r.onFile === onFile)) {
      kept.push({ containerNumber, read: seal, onFile });
      return c;
    }
    sealed += 1;
    return { ...c, sealNumber: seal };
  });
  return { containers: lines, sealed, kept };
}

/** The master-job update for the ticked MBL details (container numbers are filed separately). */
export function mblToMasterJobUpdate(
  info: Record<string, string>,
  ticked: Record<string, boolean>,
): controllers.MasterJobUpdateRequest {
  const out: controllers.MasterJobUpdateRequest = {};
  for (const [label, field] of Object.entries(MBL_TO_MASTER_JOB)) {
    const value = (info[label] ?? "").trim();
    if (!ticked[label] || !value) continue;
    const time = CLOSING_TIMES[label];
    out[field] = time ? toIsoDate(value) : value;
    if (time) out[time] = closingHour(value);
  }
  return out;
}

// MBL details that must be one of the app's options to be valid on the master job.
const MBL_OPTION_LISTS: Record<string, string> = {
  "Load Type": "Load Type",
  "Trade Direction": "Trade Direction",
  "Freight Mode": "Freight Mode",
  "Master BoL Type": "Master BoL Type",
  "Incoterms Origin": "Incoterms Origin",
  "Incoterms Destination": "Incoterms Destination",
};

/**
 * Which MBL details start ticked: everything with a home on the master job, except a
 * value that isn't one of the field's options (e.g. Master BoL Type "MBL") and one the
 * master job (`masterJob`, when there is one) holds another value for, as a booking's (MJ30 #189:
 * a second reading wrote over what somebody had corrected) — the user can still tick it.
 */
export function mblDefaultTicks(info: Record<string, string>, masterJob?: interfaces.MasterJobItem): Record<string, boolean> {
  const ticks: Record<string, boolean> = {};
  for (const [label, value] of Object.entries(info)) {
    if (!value || !(label in MBL_TO_MASTER_JOB || label === MBL_CONTAINERS_LABEL)) continue;
    const options = MBL_OPTION_LISTS[label] ? DROPDOWN_OPTIONS[MBL_OPTION_LISTS[label]] : undefined;
    const existing = mblExistingValue(masterJob, label);
    ticks[label] = (!options || options.includes(value)) && (!conflictsWithFile(label, value, existing) || writtenOtherwise(label, value, existing));
  }
  return ticks;
}

/**
 * Puts the approved cargo values of a document on a cargo line. Once a shipment has
 * container or cargo lines, its PCS, HS Code and Cargo Description are read from those
 * lines, so values kept only on the shipment would show blank. The line carries them
 * instead (pieces, HS code, description, gross weight in kg). A shipment that already
 * has cargo lines keeps its own and gets none added, so nothing is counted twice.
 */
export function withCargoLine(
  data: controllers.ShipmentUpdateRequest,
  approved: Record<string, string>,
  existingCargoItems: interfaces.CargoItemLine[] = [],
): controllers.ShipmentUpdateRequest {
  if (existingCargoItems.length > 0) return data;
  const description = (approved["Cargo Description"] ?? "").trim();
  const hsCode = (approved["HS Code"] ?? "").replace(/\D/g, "");
  const pieces = (approved["PCS"] ?? "").replace(/[^\d.]/g, "");
  const tons = parseFloat((approved["Total Weight In Tons"] ?? "").replace(",", "."));
  if (!description && !hsCode && !pieces) return data;
  const line: interfaces.CargoItemLine = {
    containerId: null,
    cargoDescription: description,
    hsCode,
    pieces,
    packageType: approved["Type Of Packages"] ?? "",
    grossWeight: Number.isFinite(tons) && tons > 0 ? String(Math.round(tons * 1000 * 1000) / 1000) : "",
    commercialInvoiceValue: "",
    currency: "",
  };
  const out: controllers.ShipmentUpdateRequest = { ...data, cargoItems: [line] };
  // Volume has no place on a cargo line; with a single container it goes on that container,
  // which is where the shipment's Total Volume (m³) is read from.
  const cbm = parseFloat((approved["Total Volume In CBM"] ?? "").replace(",", "."));
  if (out.containers?.length === 1 && !out.containers[0]!.volume && Number.isFinite(cbm) && cbm > 0) {
    out.containers = [{ ...out.containers[0]!, volume: String(cbm) }];
  }
  return out;
}

/**
 * Gives the container rows of a save their type ("40' HC") from the document's container
 * group, when there is exactly one group so the type can't be mixed up.
 */
export function withContainerType(
  data: controllers.ShipmentUpdateRequest,
  approved: Record<string, string>,
): controllers.ShipmentUpdateRequest {
  if (!data.containers?.length) return data;
  const groups = [1, 2, 3, 4]
    .map((i) => containerTypeFrom(approved[`CNTR length [${i}]`] ?? "", approved[`CNTR type [${i}]`] ?? ""))
    .filter(Boolean);
  if (groups.length !== 1) return data;
  return { ...data, containers: data.containers.map((c) => (c.type ? c : { ...c, type: groups[0]! })) };
}
