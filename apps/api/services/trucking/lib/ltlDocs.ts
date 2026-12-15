import { showPostcode } from "./rateEngine";
import { formatNumber } from "./docFormat";
import { deliveryStopOf, docLoad, docStop, loadingText, platesText, say, transportOrderDoc, transportOrderTerms, unloadByText, vehicleText, type OrderTerms } from "./truckingDocs";
import { TRIP_KIND_LABEL } from "./ltlRules";
import type { DocLanguage, DocLoad, DocParty } from "./documentTypes";
import type { LabelDoc, LtlTransportOrderDoc, ManifestDoc, ManifestRow, TransportOrderStop } from "./ltlDocumentTypes";
import type { HubAddress, LegKind, LoadInput, LtlTripKind, PriceSnapshot, ServiceLevelCode, StopInput, TripCapacity, TripFill } from "../interfaces/interfaces";

// What the LTL documents print (lib/ltlDocumentTypes.ts): the manifest of a run or line haul,
// the piece labels and the transport order with every stop. Built from the trip, its legs in
// stop order and their consignments. Pure; the PDF builders only lay them out.

/** A consignment as the LTL documents need it. */
export interface DocConsignment {
  ref: string;
  jobNumber: string;
  customerName: string;
  pickup: StopInput;
  delivery: StopInput;
  load: LoadInput;
  /** The loading day and time, and the unload-by printed at the consignee (truckingDocs loadingText, unloadByText) */
  pickupDate: string;
  pickupTime?: string | null;
  serviceLevel?: ServiceLevelCode | null;
  promisedDate?: string | null;
  promisedTime?: string | null;
  avizace?: { agreedFrom: string | null; agreedTo: string | null } | null;
}

/** A leg on the trip with its consignment, in stop order. */
export interface DocLeg {
  kind: LegKind;
  /** The far end of a line haul (the partner's depot) as stored on the leg */
  toText: string;
  toPostcode: string;
  /** A line haul's depot site as the Customer Database has it now (its street); null or left out when it could not be read */
  depot?: DepotSite | null;
  consignment: DocConsignment;
}

/** A partner's depot site: its address as the partner's Sites tab has it. */
export interface DepotSite {
  street: string;
  postcode: string;
  city: string;
}

export interface DocTrip {
  ref: string;
  kind: LtlTripKind;
  plannedPickupDate: string;
  tractorPlate: string;
  trailerPlate: string;
  driverName: string;
  driverPhone: string;
  buy: PriceSnapshot | null;
}

const joinNonEmpty = (parts: string[], sep = ", ") => parts.map((p) => p.trim()).filter(Boolean).join(sep);

/** "UN 1263, 3, II" or null. */
export const adrText = (l: LoadInput): string | null => (l.adr ? joinNonEmpty([`UN ${l.adrUn}`, l.adrClass, l.adrPackingGroup]) : null);

/** Our warehouse as a stop. */
export function hubStop(h: HubAddress): StopInput {
  return {
    siteId: null,
    name: h.name,
    street: h.street,
    postcode: h.postcode,
    city: h.city,
    country: "CZ",
    windowFrom: null,
    windowTo: null,
    contactName: "",
    contactPhone: "",
    avizaceRequired: false,
    reference: "",
    notes: "",
  };
}

/**
 * A partner's depot as a stop. The leg stores "Beta depot, 602 00 Brno" (ltl.service depotOf): the name
 * is what comes before the address, so the address is not printed twice. The address is the depot site's
 * as it is now when it was read - whole, so a depot whose postcode was corrected since never prints the new
 * street with the old town, nor no street at all (TRC-1100); else the leg's, which keeps no street.
 */
export function depotStop(text: string, postcode: string, site?: DepotSite | null): StopInput {
  const comma = text.lastIndexOf(", ");
  const tail = comma >= 0 ? text.slice(comma + 2) : "";
  const shown = showPostcode(postcode);
  const split = !!postcode && tail.startsWith(shown);
  const name = split ? text.slice(0, comma) : text;
  const city = split ? tail.slice(shown.length).trim() : "";
  const at = site?.postcode ? { street: site.street, postcode: site.postcode, city: site.city || (site.postcode === postcode ? city : "") } : { street: "", postcode, city };
  return { ...hubStop({ name, ...at, country: "CZ" }), postcode: at.postcode };
}

/** The summed load of the legs (ADR: the first ADR consignment's). */
export function summedLoad(loads: LoadInput[], description: string): DocLoad {
  const sum = (f: (l: LoadInput) => number) => Math.round(loads.reduce((a, l) => a + f(l), 0) * 100) / 100;
  const adr = loads.find((l) => l.adr);
  return {
    pieces: sum((l) => l.pieces),
    palletPlaces: sum((l) => l.palletPlaces),
    ldm: sum((l) => l.ldm),
    weightKg: sum((l) => l.weightKg),
    cbm: sum((l) => l.cbm),
    description,
    nonStackable: loads.some((l) => l.nonStackable),
    tailLift: loads.some((l) => l.tailLift),
    adr: adr ? docLoad(adr).adr : null,
  };
}

const totalsOf = (loads: LoadInput[]) => {
  const s = summedLoad(loads, "");
  return { pieces: s.pieces, palletPlaces: s.palletPlaces, ldm: s.ldm, weightKg: s.weightKg };
};

/**
 * "13.6 LDM / 24 000 kg / 33 pallet places — 82 % LDM, 41 % kg, 50 % pallet places" in the figures of
 * the manifest's language, "" without a vehicle. The pallet places are there when the vehicle has
 * any, as tripFill counts them and the screens show them (mock council S6-1); a vehicle with none
 * reads "13.6 LDM / 24 000 kg — 82 % LDM, 41 % kg" as before.
 */
export function capacityText(cap: TripCapacity | null, fill: TripFill, lang: DocLanguage): string {
  if (!cap) return "";
  const n = (v: number) => formatNumber(v, lang);
  const text = `${n(cap.ldm)} LDM / ${n(cap.kg)} kg — ${n(fill.ldmPercent ?? 0)} % LDM, ${n(fill.kgPercent ?? 0)} % kg`;
  if (!(cap.palletPlaces > 0) || fill.palletPlacesPercent == null) return text;
  const places = say(lang, "pal. míst", "pallet places");
  return `${n(cap.ldm)} LDM / ${n(cap.kg)} kg / ${n(cap.palletPlaces)} ${places} — ${n(fill.ldmPercent ?? 0)} % LDM, ${n(fill.kgPercent ?? 0)} % kg, ${n(fill.palletPlacesPercent)} % ${places}`;
}

/** Where a trip starts and ends: a pick-up run ends at our warehouse, a line haul ends at the depot, a delivery run has many ends. */
export function tripEnds(kind: LtlTripKind, legs: DocLeg[], hub: StopInput): { from: StopInput; to: StopInput | null } {
  if (kind === "PICKUP_RUN") return { from: legs[0]?.consignment.pickup ?? hub, to: hub };
  if (kind === "LINEHAUL") return { from: hub, to: legs[0] ? depotStop(legs[0].toText, legs[0].toPostcode, legs[0].depot) : null };
  return { from: hub, to: null };
}

const legNotes = (c: DocConsignment, language: DocLanguage) =>
  joinNonEmpty(
    [
      c.load.tailLift ? say(language, "čelo", "tail lift") : "",
      c.load.nonStackable ? say(language, "nestohovat", "do not stack") : "",
      c.delivery.avizaceRequired ? say(language, "avizace", "call before delivery") : "",
      c.delivery.notes,
    ],
    "; ",
  );

export interface ManifestInput {
  language: DocLanguage;
  trip: DocTrip;
  ourCompany: DocParty;
  haulier: DocParty;
  vehicle: { label: string; tailLift: boolean } | null;
  capacity: TripCapacity | null;
  fill: TripFill;
  hub: HubAddress;
  legs: DocLeg[];
}

/** The manifest (nakládací list) of a run or a line haul: one row per leg, in stop order. */
export function manifestDoc(i: ManifestInput): ManifestDoc {
  const hub = hubStop(i.hub);
  const ends = tripEnds(i.trip.kind, i.legs, hub);
  const rows: ManifestRow[] = i.legs.map((l, n) => {
    const c = l.consignment;
    return {
      seq: n + 1,
      consignmentRef: c.ref,
      jobNumber: c.jobNumber,
      customer: c.customerName,
      consignee: c.delivery.name,
      toPostcode: c.delivery.country === "CZ" ? showPostcode(c.delivery.postcode) : c.delivery.postcode,
      toCity: c.delivery.city,
      pieces: c.load.pieces,
      palletPlaces: c.load.palletPlaces,
      ldm: c.load.ldm,
      weightKg: c.load.weightKg,
      adr: adrText(c.load),
      notes: legNotes(c, i.language),
    };
  });
  const label = TRIP_KIND_LABEL[i.trip.kind];
  return {
    language: i.language,
    tripRef: i.trip.ref,
    tripKindLabel: say(i.language, label.cs, label.en),
    date: i.trip.plannedPickupDate,
    ourCompany: i.ourCompany,
    haulier: i.haulier,
    vehicleText: vehicleText(i.vehicle?.label ?? null, i.vehicle?.tailLift ?? false, i.language),
    plates: platesText(i.trip.tractorPlate, i.trip.trailerPlate),
    driver: joinNonEmpty([i.trip.driverName, i.trip.driverPhone]),
    from: docStop(ends.from, null, i.language),
    to: ends.to ? docStop(ends.to, null, i.language) : null,
    rows,
    totals: totalsOf(i.legs.map((l) => l.consignment.load)),
    capacityText: capacityText(i.capacity, i.fill, i.language),
  };
}

/** The piece labels of consignments: one per piece ("n / N"), or one per consignment. */
export function labelDocs(
  consignments: (DocConsignment & { serviceLabel: string; zoneLabel: string })[],
  perPiece: boolean,
): LabelDoc[] {
  return consignments.flatMap((c): LabelDoc[] => {
    const count = Math.max(1, Math.round(c.load.pieces));
    const base = {
      consignmentRef: c.ref,
      jobNumber: c.jobNumber,
      pieceCount: count,
      sender: c.pickup.name,
      consignee: c.delivery.name,
      toStreet: c.delivery.street,
      toPostcode: c.delivery.country === "CZ" ? showPostcode(c.delivery.postcode) : c.delivery.postcode,
      toCity: c.delivery.city,
      zoneLabel: c.zoneLabel,
      serviceLabel: c.serviceLabel,
      adr: c.load.adr,
      tailLift: c.load.tailLift,
      weightKg: c.load.weightKg,
    };
    return perPiece ? Array.from({ length: count }, (_, n) => ({ ...base, pieceNo: n + 1 })) : [{ ...base, pieceNo: null }];
  });
}

export interface LtlTransportOrderInput extends Omit<ManifestInput, "capacity" | "fill"> {
  issuedAt: Date;
  paymentDays: number;
  pickupPin: string | null;
  /** No PIN: the order says the dispatcher gives it (the haulier portal's copy) */
  pinAsGiven?: boolean;
  podLink: string | null;
  /** Our conditions and where the haulier answers (D27) */
  terms?: OrderTerms;
}

/**
 * The transport order of an LTL trip: the single pick-up / delivery describe where the trip
 * starts and ends, and every leg is a stop (a pick-up run's pick-ups, a delivery run's
 * deliveries, a line haul's drop at the depot).
 */
export function ltlTransportOrderDoc(i: LtlTransportOrderInput): LtlTransportOrderDoc {
  const hub = hubStop(i.hub);
  const ends = tripEnds(i.trip.kind, i.legs, hub);
  const loads = i.legs.map((l) => l.consignment.load);
  const refs = i.legs.map((l) => l.consignment.ref);
  const jobs = [...new Set(i.legs.map((l) => l.consignment.jobNumber))];
  const load = summedLoad(loads, say(i.language, `Sběrná zásilka, ${refs.length} zásilek`, `Groupage, ${refs.length} consignment${refs.length === 1 ? "" : "s"}`));
  const base = transportOrderDoc({
    language: i.language,
    issuedAt: i.issuedAt,
    ourCompany: i.ourCompany,
    haulier: i.haulier,
    paymentDays: i.paymentDays,
    trip: i.trip,
    vehicle: i.vehicle,
    consignment: { ref: refs.join(", "), jobNumber: jobs.join(", "), pickup: ends.from, delivery: ends.to ?? ends.from, load: loads[0] ?? emptyLoad },
    pickupPin: i.pickupPin,
    pinAsGiven: i.pinAsGiven,
    podLink: i.podLink,
    terms: i.terms,
  });
  const stops: TransportOrderStop[] = i.legs.map((l) => {
    const c = l.consignment;
    const at = l.kind === "PICKUP" ? c.pickup : l.kind === "LINEHAUL" ? depotStop(l.toText, l.toPostcode, l.depot) : c.delivery;
    // When to load and unload by, as the FTL order says it (Owl Council 3, R5 · S2): the pick-up day
    // and time at a pick-up, the unload-by at the consignee; a line haul's depot stop has its own trip day.
    const stop =
      l.kind === "PICKUP"
        ? docStop(at, loadingText(c.pickupDate, c.pickupTime, i.language), i.language)
        : l.kind === "DELIVERY"
          ? docStop(deliveryStopOf(at, c), unloadByText(c, i.language), i.language)
          : docStop(at, null, i.language);
    return { ...stop, kind: l.kind === "PICKUP" ? "PICKUP" : "DELIVERY", consignmentRef: c.ref, load: docLoad(c.load) };
  });
  return {
    ...base,
    delivery: docStop(ends.to ?? hub, null, i.language),
    load,
    terms: transportOrderTerms(i.language, { adr: load.adr, paymentDays: i.paymentDays, pinPrinted: !!i.pickupPin, ...i.terms }),
    stops,
    totals: totalsOf(loads),
  };
}

const emptyLoad: LoadInput = {
  pieces: 0,
  palletPlaces: 0,
  ldm: 0,
  weightKg: 0,
  cbm: 0,
  adr: false,
  adrUn: "",
  adrClass: "",
  adrPackingGroup: "",
  nonStackable: false,
  tailLift: false,
  b2c: false,
  description: "",
};
