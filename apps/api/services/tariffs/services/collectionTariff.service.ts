import { APIError } from "encore.dev/api";
import { isRealYmd } from "../../../lib/businessDate";
import { iso } from "../../../lib/db/serialize";
import type { Actor } from "../../../lib/rbac";
import type {
  CollectionConsignment,
  CollectionData,
  CollectionFreightMode,
  CollectionHaulierItem,
  CollectionHub,
  CollectionLayout,
  CollectionOffer,
  CollectionPrice,
  CollectionTableView,
  CollectionTariffItem,
  CollectionTariffVersionDetail,
  CollectionTry,
  TariffFile,
  TariffFinding,
} from "../interfaces/interfaces";
import { convertCollection } from "../lib/collectionConvert";
import { collectionLayoutProblem, parseCollectionLayout } from "../lib/collectionLayout";
import { matrixFor, priceIn, zoneFor, type PricingRow } from "../lib/collectionPricing";
import { readCountry, readInlandCountry } from "../lib/countryNames";
import { sheetPreview, sheetsNotShown, type Sheet } from "../lib/sheet";
import { tariffRepository, type VersionDates } from "../repositories/tariff.repository";
import type { CollectionRateRecord, TariffVersionRecord } from "../schemas/tariff.schema";
import { readCollectionLayout } from "./collectionLayoutReader.service";
import {
  approveVersion,
  changeVersionDates,
  businessToday,
  changesOf,
  discardVersion,
  draftSheets,
  offeringSuppliers,
  readFields,
  refuseSameFile,
  replaceDraft,
  saveDraft,
  sheetsOf,
  sourceFile,
  supplierGlance,
  supplierTariffs,
  suppliersOf,
  ratingRank,
  summaryOf,
  tariffName,
  unusableLayout,
  updateTariff,
  uploadTarget,
  uploadedFile,
  userName,
  versionOfMode,
  type ReadFields,
  type SupplierCompany,
  type SupplierTariffs,
} from "./tariffFiles";

// First / last mile hauliers' tariffs (Tariffs → Last / First Mile Collections): a manager uploads
// the haulier's own Excel file, the AI reads where each part is kept, the code reads every figure
// into a draft, and a manager approves it. Approved versions price the collection and delivery of
// LCL and air consignments between our hub and the customer (Sales → Pricing). Everyone may look.

const FREIGHT_MODES: readonly CollectionFreightMode[] = ["sea_lcl", "air"];
const FREIGHT_LABEL: Record<CollectionFreightMode, string> = { sea_lcl: "Sea LCL", air: "Air" };

// How many first rows of each sheet are kept for correcting the layout by hand.
const PREVIEW_ROWS = 40;

/** A postcode as typed ("252 61", "25261") as its 5 digits; null when it is none. */
const postcodeOf = (text: string | null | undefined): string | null => {
  const digits = (text ?? "").replace(/\s/g, "");
  return /^\d{5}$/.test(digits) ? digits : null;
};
const showPostcode = (p: string) => `${p.slice(0, 3)} ${p.slice(3)}`;

export interface CollectionUpload {
  supplierCustomerId: string;
  /** The tariff the file is a new version of; a new tariff of the haulier when left out. */
  tariffId?: string;
  /** A new tariff's freight; needed when tariffId is left out, ignored otherwise. */
  freightModes?: CollectionFreightMode[];
  fileName: string;
  fileBase64: string;
  /** Upload although the same file is already there */
  allowSameFile?: boolean;
}

export interface CollectionHaulierDetail {
  haulier: CollectionHaulierItem;
  tariffs: CollectionTariffItem[];
}

export interface CollectionTariffFields {
  id: string;
  name: string;
  freightModes: CollectionFreightMode[];
}

export type CollectionLeg = "collection" | "delivery";

/** A consignment and its route, as one version is tried with or the tariffs are asked for offers. */
export interface CollectionRoute extends CollectionConsignment {
  /** Our hub's postcode */
  hubPostcode: string;
  /** The customer's postcode */
  customerPostcode: string;
  /** collection: from the customer to our hub; delivery (when left out): from our hub to the customer */
  leg?: CollectionLeg;
}

export interface CollectionOffersQuery extends CollectionConsignment {
  freightMode: CollectionFreightMode;
  /** Our hub's postcode; the hub set for the freight mode when left out */
  hubPostcode?: string;
  customerPostcode: string;
  /** ISO country of the customer's address; CZ or SK by the postcode when left out */
  customerCountry?: string;
  /** collection: from the customer to our hub; delivery (when left out): from our hub to the customer */
  leg?: CollectionLeg;
  /** YYYY-MM-DD the prices must be valid on */
  date: string;
}

export interface CollectionOffersResult {
  /** Every haulier's price for the consignment, cheapest first */
  offers: CollectionOffer[];
  /** The hub postcode used; null when none is set or typed */
  hubPostcode: string | null;
  /** Why some tariffs have no price, and what is missing */
  notes: string[];
  /**
   * The tariffs that may well price the route, only not now or not here: our hub is not set or not in its list, the
   * consignment is over the last band (priced individually), the supplier is held. The overnight
   * check keeps a quote's line of such a tariff instead of taking its price for gone.
   */
  refusals: { tariffId: string; reason: string }[];
  /** The first of those reasons, when no tariff offers anything; null otherwise */
  refused: string | null;
}

/** A day as users read it: "2026-11-30" is "30.11.2026". */
const showDay = (ymd: string) => ymd.split("-").reverse().join(".");

/**
 * The country the customer is in: the one given, or else the one whose postcode it is of the two that
 * share the 5 digits - Slovak postcodes start with 0, 8 or 9, Czech ones with 1 to 7.
 */
function customerCountryOf(country: string | undefined, postcode: string): string {
  const given = country?.trim();
  if (!given) return /^[089]/.test(postcode) ? "SK" : "CZ";
  const code = readCountry(given);
  if (!code) throw APIError.invalidArgument(`The customer's country "${given}" is not known: use a 2-letter code, e.g. CZ`);
  return code;
}

/** The country our hub's postcode is in: that of the hub set with this postcode (the freight's own first), else by the postcode. */
function hubCountryOf(hubs: CollectionHub[], hubPostcode: string | undefined, freightMode?: CollectionFreightMode): string | undefined {
  const postcode = postcodeOf(hubPostcode);
  if (!postcode) return undefined;
  const set = hubs.filter((h) => h.postcode === postcode);
  const country = (set.find((h) => h.freightMode === freightMode) ?? set[0])?.country;
  // One set before its country was checked can hold "CR" for Czechia, or a code that is none.
  return (country && readInlandCountry(country)) || customerCountryOf(undefined, postcode);
}

/** Why the prices of a supplier held in the Customer Database are not offered, in words. */
function heldBecause(s: SupplierCompany): string {
  if (!s.inUse) return 'is marked "Not in use" in the Customer Database';
  return s.approvalStatus === "pending" ? "is waiting for approval in the Customer Database" : "was declined in the Customer Database";
}

/** The freight modes chosen for a tariff, each once and in list order; refused when none or one unknown. */
function chosenFreightModes(modes: readonly string[] | undefined): CollectionFreightMode[] {
  const unknown = (modes ?? []).find((m) => !FREIGHT_MODES.includes(m as CollectionFreightMode));
  if (unknown) throw APIError.invalidArgument(`"${unknown}" is neither Sea LCL nor Air`);
  const chosen = FREIGHT_MODES.filter((m) => modes?.includes(m));
  if (!chosen.length) throw APIError.invalidArgument("Choose what the tariff collects and delivers: Sea LCL, Air or both");
  return chosen;
}

const layoutOf = (v: TariffVersionRecord) => v.layout as CollectionLayout;

// What a layout reads from the file, and what a draft is saved with besides it. `extra`: what was
// found besides the checks.
function convertDraft(sheets: Sheet[], layout: CollectionLayout, extra: TariffFinding[] = []): { data: CollectionData; fields: ReadFields } {
  const problem = collectionLayoutProblem(layout, sheets);
  const { data, findings } = problem ? { data: { rates: [], regions: [], distances: [], areas: [] }, findings: [unusableLayout(problem)] } : convertCollection(sheets, layout);
  const preview = sheets.map((s) => sheetPreview(s, PREVIEW_ROWS));
  return { data, fields: readFields({ layout, currency: layout.currency, findings: [...findings, ...extra], rowCount: data.rates.length }, preview) };
}

const haulierOf = (s: SupplierTariffs, day: string): CollectionHaulierItem => ({
  ...supplierGlance(s, day),
  freightModes: FREIGHT_MODES.filter((m) => s.tariffs.some((t) => t.freightModes.includes(m))),
});

/** A consignment's weight, volume and longest piece as the tariffs price it; refused when one is out of range. */
function checkConsignment(c: CollectionConsignment): void {
  const limits = [
    ["weight", c.weightKg, 1_000_000],
    ["volume", c.cbm, 10_000],
    ["longest piece", c.longestCm, 100_000],
  ] as const;
  for (const [name, value, max] of limits) {
    if (value !== null && !(value >= 0 && value <= max)) throw APIError.invalidArgument(`The ${name} must be 0 to ${max.toLocaleString("en-US")}`);
  }
}

const pricingRows = (rows: CollectionRateRecord[]): PricingRow[] => rows.map((r) => ({ matrix: r.matrix, weightToKg: r.weightToKg, volumeToCbm: r.volumeToCbm, prices: r.prices }));

type VersionPrice =
  | { ok: true; price: CollectionPrice; hubPlace: string; customerPlace: string }
  // `refusal`: the tariff could price the route, but for our hub (not set, or not in its list) or a consignment over its bands.
  | { ok: false; problem: string; refusal?: string; hubPlace: string; customerPlace: string };

/**
 * What one version asks for a consignment between our hub and the customer. By distance: both
 * postcodes' regions in the tariff's own list, the km between them, the table of the customer's
 * country and the zone that km falls in. By postcode area: the customer's area, its zone and country.
 * `country`: where the customer is; the postcode is then looked for in that country alone, as another
 * one can have the same 5 digits. Left out, the tariff's own list says it. `hubCountry`: the same
 * for our hub's postcode.
 */
async function priceVersion(companyId: string, v: TariffVersionRecord, route: CollectionRoute & { freightMode?: CollectionFreightMode }, hubCountry: string | undefined, country?: string): Promise<VersionPrice> {
  const layout = layoutOf(v);
  const hubPostcode = postcodeOf(route.hubPostcode);
  const customerPostcode = postcodeOf(route.customerPostcode);
  const none = (problem: string, hubPlace = "", customerPlace = "", refusal?: string): VersionPrice => ({ ok: false, problem, refusal, hubPlace, customerPlace });
  if (!customerPostcode) return none("the customer's postcode is not 5 digits");

  if (country && matrixFor(layout, country) < 0) return none(`it has no prices for ${country}`);
  const inCountry = country ? ` for ${country}` : "";

  let matrix: number;
  let zone: number;
  let km: number | null = null;
  let hubPlace = "";
  let customerPlace = "";
  if (layout.zoneBy === "distance") {
    if (!hubPostcode) return none("our hub's postcode is not set", "", "", `our hub${route.freightMode ? ` for ${FREIGHT_LABEL[route.freightMode]}` : ""} is not set in Tariffs`);
    const [hub, customer] = await Promise.all([tariffRepository.regionOf(companyId, v.id, hubPostcode, hubCountry), tariffRepository.regionOf(companyId, v.id, customerPostcode, country)]);
    hubPlace = hub?.place ?? "";
    customerPlace = customer?.place ?? "";
    if (!hub) {
      // Our hub may be set wrong: no reason to take the price a quote has from this tariff for gone.
      const missing = (whose: string) => `our hub's postcode ${showPostcode(hubPostcode)} is not in ${whose} postcode list for ${hubCountry}`;
      return none(missing("its"), hubPlace, customerPlace, missing("the tariff's"));
    }
    if (!customer) return none(`postcode ${showPostcode(customerPostcode)} is not in its postcode list${inCountry}`, hubPlace, customerPlace);
    // The way the goods go: a tariff may have other km there than back.
    const [from, to] = route.leg === "collection" ? [customer.region, hub.region] : [hub.region, customer.region];
    km = (await tariffRepository.distanceBetween(companyId, v.id, from, to)) ?? (hub.region === customer.region ? layout.sameRegionKm : null);
    if (km === null) return none(`its distance list has no km between regions ${hub.region} and ${customer.region}`, hubPlace, customerPlace);
    matrix = matrixFor(layout, customer.country);
    if (matrix < 0) return none(`it has no prices for ${customer.country}`, hubPlace, customerPlace);
    zone = zoneFor(layout, matrix, { km });
    const last = layout.matrices[matrix]!.zones.at(-1)?.kmTo;
    if (zone < 0) return none(`${km} km is further than its last zone (${last} km)`, hubPlace, customerPlace);
  } else {
    const area = await tariffRepository.areaOf(companyId, v.id, customerPostcode, country);
    if (!area) return none(`postcode ${showPostcode(customerPostcode)} is in none of its areas${inCountry}`);
    matrix = matrixFor(layout, area.country);
    if (matrix < 0) return none(`it has no prices for ${area.country}`);
    zone = zoneFor(layout, matrix, { zone: area.zone });
    if (zone < 0) return none(`its tables have no column for zone ${area.zone}`);
  }

  const rates = pricingRows(await tariffRepository.collectionRates(companyId, v.id));
  const priced = priceIn(layout, rates, matrix, zone, route, km);
  if (priced.ok) {
    const { ok: _, ...price } = priced;
    return { ok: true, price, hubPlace, customerPlace };
  }
  const why: Record<typeof priced.reason, string> = {
    no_rows: `its table for ${layout.matrices[matrix]!.country} has no prices`,
    no_weight: "the consignment has no weight, and no volume this tariff counts as weight",
    too_heavy: `${priced.chargeableKg?.toLocaleString("en-US")} kg is over its heaviest band (${priced.maxKg?.toLocaleString("en-US")} kg): the haulier prices it individually`,
    too_big: "the volume is over its largest volume band: the haulier prices it individually",
    no_price: "it has no price for that weight in that zone",
  };
  const overBands: Partial<typeof why> = {
    too_heavy: `${priced.chargeableKg?.toLocaleString("en-US")} kg is over the tariff's heaviest band`,
    too_big: "the volume is over the tariff's largest volume band",
  };
  return none(why[priced.reason], hubPlace, customerPlace, overBands[priced.reason]);
}

// The price tables as read, lightest row first, for the version page.
function tablesOf(layout: CollectionLayout, rates: CollectionRateRecord[]): CollectionTableView[] {
  return layout.matrices.map((m, i) => ({
    label: m.label,
    country: m.country,
    zones: m.zones.map((z) => z.label),
    rows: rates.filter((r) => r.matrix === i).map((r) => ({ rowNo: r.rowNo, weightToKg: r.weightToKg, volumeToCbm: r.volumeToCbm, prices: r.prices })),
  }));
}

class CollectionTariffService {
  /** The first / last mile hauliers with their tariffs at a glance, by company name. */
  async hauliers(companyId: string): Promise<CollectionHaulierItem[]> {
    const today = businessToday();
    return (await supplierTariffs(companyId, "collection")).map((s) => haulierOf(s, today));
  }

  /** One haulier with all its tariffs and their versions. */
  async haulier(companyId: string, customerId: string): Promise<CollectionHaulierDetail> {
    const [found] = await supplierTariffs(companyId, "collection", [customerId]);
    if (!found) throw APIError.notFound("This company is not a first / last mile haulier in the Customer Database");
    const changes = await changesOf(companyId, found.tariffs.map((t) => t.id));
    return {
      haulier: haulierOf(found, businessToday()),
      tariffs: found.tariffs.map((t) => ({
        id: t.id,
        name: t.name,
        supplierCustomerId: t.supplierCustomerId,
        freightModes: t.freightModes,
        versions: found.versions.filter((v) => v.tariffId === t.id).map(summaryOf),
        updatedAt: iso(t.updatedAt),
        changes: changes.get(t.id) ?? [],
      })),
    };
  }

  /** Reads an uploaded tariff file into a new draft: the AI reads where each part is, the code every figure. */
  async upload(actor: Actor, req: CollectionUpload): Promise<CollectionTariffVersionDetail> {
    const file = uploadedFile(req);
    const target = await uploadTarget(actor.companyID, "collection", req.supplierCustomerId, req.tariffId);
    const { supplier, tariff } = target;
    // Checked before the AI is asked: a new tariff cannot be saved without them.
    const freightModes = tariff ? null : chosenFreightModes(req.freightModes);
    await refuseSameFile(actor.companyID, target, file, req.allowSameFile);

    const sheets = await sheetsOf(file.bytes, file.fileName, { hidden: true });
    const previous = (tariff?.layout ?? null) as CollectionLayout | null;
    const layout = await readCollectionLayout(sheets, previous);
    const { data, fields } = convertDraft(sheets, layout, sheetsNotShown(sheets));
    const versionId = await saveDraft(
      actor,
      file,
      tariff ? { tariffId: tariff.id } : { supplierCustomerId: supplier.id, mode: "collection", name: layout.name, ports: [], directions: [], freightModes: freightModes! },
      { ...fields, layoutSource: previous ? "remembered" : "ai" },
      data,
      { allowSameFile: req.allowSameFile },
    );
    return this.version(actor.companyID, versionId);
  }

  /** A version with its layout, findings, the first rows of the file, its price tables and how many rows it holds. */
  async version(companyId: string, versionId: string): Promise<CollectionTariffVersionDetail> {
    const { v, t } = await versionOfMode(companyId, versionId, "collection");
    const layout = layoutOf(v);
    const [[supplier], rates, counts, changes] = await Promise.all([
      suppliersOf("collection", [t.supplierCustomerId]),
      tariffRepository.collectionRates(companyId, v.id),
      tariffRepository.collectionCounts(companyId, v.id),
      changesOf(companyId, [t.id]),
    ]);
    return {
      ...summaryOf(v),
      tariff: { id: t.id, name: t.name, supplierCustomerId: t.supplierCustomerId, supplierName: supplier?.companyName ?? "", freightModes: t.freightModes },
      layout,
      findings: v.findings,
      preview: v.preview,
      counts,
      tables: tablesOf(layout, rates),
      changes: changes.get(t.id) ?? [],
    };
  }

  /** Reads a draft's file again with a corrected layout; its rows and findings are replaced. */
  async relayout(actor: Actor, versionId: string, input: CollectionLayout, seenAt?: string): Promise<CollectionTariffVersionDetail> {
    const layout = parseCollectionLayout(input);
    const { v } = await versionOfMode(actor.companyID, versionId, "collection");
    const { data, fields } = convertDraft(await draftSheets(v, { hidden: true }), layout);
    await replaceDraft(actor, versionId, fields, data, seenAt);
    return this.version(actor.companyID, versionId);
  }

  /** Approves a draft without errors: it prices from its start date, earlier versions give way. */
  async approve(actor: Actor, versionId: string, seenAt?: string): Promise<CollectionTariffVersionDetail> {
    await versionOfMode(actor.companyID, versionId, "collection");
    await approveVersion(actor, versionId, seenAt);
    return this.version(actor.companyID, versionId);
  }

  /** Changes an approved version's dates (it must not overlap another active version of the tariff). */
  async setDates(actor: Actor, versionId: string, dates: VersionDates, seenAt?: string): Promise<CollectionTariffVersionDetail> {
    await changeVersionDates(actor, versionId, "collection", dates, seenAt);
    return this.version(actor.companyID, versionId);
  }

  /** Throws a draft away; the file stays in storage with the soft-deleted version. */
  async discard(companyId: string, versionId: string, seenAt?: string): Promise<void> {
    await discardVersion(companyId, versionId, "collection", seenAt);
  }

  /** The file a version was read from. */
  async source(companyId: string, versionId: string): Promise<TariffFile> {
    return sourceFile(companyId, versionId, "collection");
  }

  /** What one version (a draft too) asks for a consignment between two postcodes: "Try a route". */
  async tryRoute(companyId: string, versionId: string, route: CollectionRoute): Promise<CollectionTry> {
    checkConsignment(route);
    const { v } = await versionOfMode(companyId, versionId, "collection");
    // The countries whose postcodes tell them apart, as on a quote; for a tariff to others too its own list says.
    const postcode = postcodeOf(route.customerPostcode);
    const country = postcode && layoutOf(v).matrices.every((m) => m.country === "CZ" || m.country === "SK") ? customerCountryOf(undefined, postcode) : undefined;
    const priced = await priceVersion(companyId, v, route, hubCountryOf(await tariffRepository.hubs(companyId), route.hubPostcode), country);
    return priced.ok
      ? { price: priced.price, problem: null, hubPlace: priced.hubPlace, customerPlace: priced.customerPlace }
      : { price: null, problem: priced.problem, hubPlace: priced.hubPlace, customerPlace: priced.customerPlace };
  }

  /**
   * Every first / last mile haulier's price for a consignment between our hub and the customer: the
   * approved versions valid on the day, of tariffs ticked for the freight. Cheapest first; the notes
   * say which tariffs could not price it and why.
   */
  async offers(companyId: string, req: CollectionOffersQuery): Promise<CollectionOffersResult> {
    if (!FREIGHT_MODES.includes(req.freightMode)) throw APIError.invalidArgument("The freight is Sea LCL or Air");
    if (!isRealYmd(req.date)) throw APIError.invalidArgument("The date must be a day YYYY-MM-DD");
    checkConsignment(req);
    const notes: string[] = [];
    const hubs = await tariffRepository.hubs(companyId);
    const hub = req.hubPostcode?.trim() ? req.hubPostcode : hubs.find((h) => h.freightMode === req.freightMode)?.postcode;
    if (!postcodeOf(hub)) notes.push(`Our hub for ${FREIGHT_LABEL[req.freightMode]} is not set: a manager sets it on Tariffs → Last / First Mile Collections`);
    const customerPostcode = postcodeOf(req.customerPostcode);
    if (!customerPostcode) return { offers: [], hubPostcode: postcodeOf(hub), notes: [...notes, "Type the customer's 5-digit postcode"], refusals: [], refused: null };
    const country = customerCountryOf(req.customerCountry, customerPostcode);

    const candidates = await tariffRepository.collectionCandidates(companyId, req.freightMode, req.date);
    const { offering, held } = await offeringSuppliers("collection", [...new Set(candidates.map((c) => c.tariff.supplierCustomerId))]);
    const names = new Map(offering.map((h) => [h.id, h]));
    const heldBy = new Map(held.map((h) => [h.id, h]));
    const refusals: CollectionOffersResult["refusals"] = [];
    for (const { tariff } of candidates) {
      if (names.has(tariff.supplierCustomerId)) continue;
      const supplier = heldBy.get(tariff.supplierCustomerId);
      if (supplier) {
        notes.push(`${supplier.companyName} (${tariff.name}): not offered, as the haulier ${heldBecause(supplier)}`);
        refusals.push({ tariffId: tariff.id, reason: `${supplier.companyName} ${heldBecause(supplier)}` });
      } else {
        // A company that is no first / last mile haulier any more has no tariffs to offer.
        notes.push(`${tariff.name}: not offered, as its company is not a first / last mile haulier in the Customer Database`);
      }
    }
    const route = { ...req, hubPostcode: hub ?? "" };
    const hubCountry = hubCountryOf(hubs, hub, req.freightMode);
    const asked = candidates.filter((c) => names.has(c.tariff.supplierCustomerId));
    // Each version is priced from its own lists; they are asked side by side, not one after another.
    const prices = await Promise.all(asked.map((c) => priceVersion(companyId, c.version, route, hubCountry, country)));
    const offers: CollectionOffer[] = [];
    for (const [i, { version, tariff }] of asked.entries()) {
      const supplier = names.get(tariff.supplierCustomerId)!;
      const supplierName = supplier.companyName;
      const priced = prices[i]!;
      if (!priced.ok) {
        notes.push(`${supplierName} (${tariff.name}): ${priced.problem}`);
        if (priced.refusal) refusals.push({ tariffId: tariff.id, reason: priced.refusal });
        continue;
      }
      offers.push({
        ...priced.price,
        versionId: version.id,
        versionNo: version.versionNo,
        tariffId: tariff.id,
        tariffName: tariff.name,
        supplierCustomerId: tariff.supplierCustomerId,
        supplierName,
        supplierRating: supplier.rating,
        validTo: version.validTo,
        hubPlace: priced.hubPlace,
        customerPlace: priced.customerPlace,
      });
    }
    offers.sort((a, b) => a.total - b.total || ratingRank(b.supplierRating) - ratingRank(a.supplierRating) || a.supplierName.localeCompare(b.supplierName));
    if (!candidates.length) notes.push(`No approved collections tariff for ${FREIGHT_LABEL[req.freightMode]} is valid on ${showDay(req.date)}`);
    return { offers, hubPostcode: postcodeOf(hub), notes, refusals, refused: offers.length ? null : (refusals[0]?.reason ?? null) };
  }

  async hubs(companyId: string): Promise<CollectionHub[]> {
    return tariffRepository.hubs(companyId);
  }

  /** Sets our hub for a freight mode (manager). */
  async setHub(actor: Actor, hub: CollectionHub): Promise<CollectionHub> {
    if (!FREIGHT_MODES.includes(hub.freightMode)) throw APIError.invalidArgument("The freight is Sea LCL or Air");
    const postcode = postcodeOf(hub.postcode);
    if (!postcode) throw APIError.invalidArgument("The hub's postcode must be 5 digits, e.g. 252 61");
    const typed = hub.country.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(typed)) throw APIError.invalidArgument("The country is a 2-letter code, e.g. CZ");
    // No haulage goes from Costa Rica or Suriname: "CR" and "SR" mean Czechia and Slovakia here too.
    const country = readInlandCountry(typed);
    if (!country) throw APIError.invalidArgument(`The country "${typed}" is not known: use a 2-letter code, e.g. CZ`);
    const saved: CollectionHub = { freightMode: hub.freightMode, postcode, country, label: hub.label.trim().slice(0, 100) };
    await tariffRepository.setHub(actor.companyID, saved, await userName(actor.userID));
    return saved;
  }

  /** Changes a tariff's name and freight; its versions and prices stay as they are. */
  async update(actor: Actor, tariffId: string, req: { name: string; freightModes: CollectionFreightMode[] }, seenAt?: string): Promise<CollectionTariffFields> {
    const name = tariffName(req.name);
    const freightModes = chosenFreightModes(req.freightModes);
    const row = await updateTariff(actor, tariffId, "collection", { name, freightModes }, seenAt);
    return { id: row.id, name: row.name, freightModes: row.freightModes };
  }
}

export const collectionTariffService = new CollectionTariffService();
