import { APIError } from "encore.dev/api";
import { auth } from "~encore/clients";
import { isRealYmd } from "../../../lib/businessDate";
import { iso } from "../../../lib/db/serialize";
import { fold } from "../../../lib/geo/format";
import type { Actor } from "../../../lib/rbac";
import type {
  ColumnLetter,
  OceanData,
  OceanLayout,
  OceanOffer,
  OceanOfferContainer,
  OceanPlace,
  OceanPort,
  RailDirection,
  SheetPreview,
  SupplierTariffVersion,
  TariffChange,
  TariffFile,
  TariffFinding,
} from "../interfaces/interfaces";
import { findingTotals } from "../lib/railConvert";
import { convertOcean, type PortNeed } from "../lib/oceanConvert";
import { nameWithLimits, oceanFieldName, oceanLayoutProblem, parseOceanLayout, surchargeLimits, type SurchargeLimit } from "../lib/oceanLayout";
import { candidateShown, countriesFor, isShortCode, nameVariants, namedPortCode, placeFor, placeWhere, portCodeFor, splitPorts, type IsPort, type PortToken } from "../lib/oceanPorts";
import { oceanEquipmentOf, rateOffer, type OceanContainer } from "../lib/oceanPricing";
import { showDay } from "../lib/tariffChanges";
import { RAIL_DIRECTIONS, chosenDirections } from "../lib/tariffPorts";
import { sheetPreview, sheetsNotShown, type CellValue, type Sheet } from "../lib/sheet";
import { tariffRepository, type OceanPick, type VersionDates } from "../repositories/tariff.repository";
import type { OceanPortRecord, TariffVersionRecord } from "../schemas/tariff.schema";
import { readOceanLayout } from "./oceanLayoutReader.service";
import {
  approveVersion,
  changeVersionDates,
  changesOf,
  businessToday,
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
  versionOfMode,
  type ReadFields,
  type SupplierCompany,
  type SupplierTariffs,
} from "./tariffFiles";

// Shipping lines' tariffs (Tariffs → Shipping Lines): a manager uploads the line's own Excel rate
// document, the AI reads where each rate table and surcharge rule is, the code reads every rate and
// matches the port names to the UN/LOCODE place list, a manager picks the ports it could not match
// and approves. Approved versions price a Sea FCL quote's ocean freight (Sales → Pricing).

const PREVIEW_ROWS = 40;

// Why a port is not picked on a version that is no draft (any more).
const PORTS_OF_DRAFT_ONLY = "Only a draft's ports can be changed";

// The most candidates kept for a port name a user has to pick.
const MAX_CANDIDATES = 8;
// The most place-list lookups asked of the auth service at once: a rate document names a few
// hundred ports, each in up to three ways of writing.
const LOOKUP_BATCH = 200;
// The most container lines priced at once, as for rail.
const MAX_CONTAINER_LINES = 20;

/** A shipping line (a Customer Database company with the role) with its tariffs at a glance. */
export interface ShippingLineItem {
  customerId: string;
  companyName: string;
  ico: string;
  city: string;
  country: string;
  tariffCount: number;
  directions: RailDirection[];
  /** Versions that price today */
  activeCount: number;
  draftCount: number;
  /** The soonest end of an active version, YYYY-MM-DD; null when none ends */
  activeUntil: string | null;
  /** The last day it has a tariff pricing without a gap, later versions counted; null when one never ends, or none prices today (K12) */
  coveredUntil: string | null;
  /** The supplier rating from the Customer Database, 0–5 stars, null when not rated */
  rating: number | null;
  /** False for a supplier marked "Not in use" in the Customer Database: its prices are not offered on quotes */
  inUse: boolean;
  /** "" = approved; "pending" or "declined" in Company approval: its prices are not offered either */
  approvalStatus: string;
}

export interface OceanTariffItem {
  id: string;
  name: string;
  supplierCustomerId: string;
  directions: RailDirection[];
  /** Newest first */
  versions: SupplierTariffVersion[];
  /** When its name or directions last changed: sent back as `seenAt` with a change */
  updatedAt: string;
  /** The changes of the tariff and its versions' dates, newest first */
  changes: TariffChange[];
}

export interface ShippingLineDetail {
  line: ShippingLineItem;
  tariffs: OceanTariffItem[];
}

export interface OceanTariffFields {
  id: string;
  name: string;
  directions: RailDirection[];
}

export interface OceanTariffRef {
  id: string;
  name: string;
  supplierCustomerId: string;
  supplierName: string;
  directions: RailDirection[];
}

export interface OceanTariffVersionDetail extends SupplierTariffVersion {
  tariff: OceanTariffRef;
  layout: OceanLayout;
  findings: TariffFinding[];
  preview: SheetPreview[];
  /** Every port name of the file and what it means, those still to match first */
  ports: OceanPort[];
  /** How many port names are still to match: approval waits for them */
  pendingPorts: number;
  /** The changes of the tariff and its versions' dates, newest first */
  changes: TariffChange[];
}

/** An ocean rate as listed on the version page. */
export interface OceanRateView {
  id: string;
  table: number;
  rowNo: number;
  polName: string;
  polCode: string | null;
  podName: string;
  podCode: string | null;
  via: string;
  currency: string;
  prices: Record<string, number>;
  /** The currency of the prices in another one than the row's, by equipment */
  currencies?: Record<string, string>;
  note: string;
}

export interface OceanRatePage {
  rates: OceanRateView[];
  /** How many rates match the filter */
  total: number;
}

export interface OceanUpload {
  supplierCustomerId: string;
  /** The tariff the file is a new version of; a new tariff of the line when left out. */
  tariffId?: string;
  /** A new tariff's import / export; needed when tariffId is left out, ignored otherwise. */
  directions?: RailDirection[];
  fileName: string;
  fileBase64: string;
  /** Upload although the same file is already there */
  allowSameFile?: boolean;
}

export interface OceanOffersQuery {
  direction: RailDirection;
  /** The quote's port of loading, UN/LOCODE */
  polCode: string;
  /** The quote's port of discharge, UN/LOCODE */
  podCode: string;
  /** Every port of loading the tariffs have to the port of discharge, not only polCode */
  comparePols: boolean;
  /** YYYY-MM-DD the rates must be valid on */
  date: string;
  /** The quote's container lines */
  containers: OceanOfferContainer[];
  /** The cargo is dangerous goods: IMO surcharges apply */
  dangerous: boolean;
}

export interface OceanOffersResult {
  /** Every way a shipping line takes the containers from port to port; the caller ranks them in its own currency */
  offers: OceanOffer[];
  /** What is not priced and why, the fees only charged on a manual booking, what is not included */
  notes: string[];
  /** The tariffs that serve the route but are not offered, as their shipping line is not in use or not approved */
  refusals: { tariffId: string; reason: string }[];
  /** The first of those reasons when nothing is offered; null otherwise */
  refused: string | null;
}

const layoutOf = (v: TariffVersionRecord) => v.layout as OceanLayout;
const portKey = (side: string, name: string) => `${side}|${name}`;

const portOf = (p: OceanPortRecord): OceanPort => ({ side: p.side, name: p.name, countryHint: p.countryHint, code: p.code, status: p.status, candidates: p.candidates });

/**
 * The places of the codes, and the candidates of each name, asked of the place list a batch at a time.
 * Ports, so a carrier code is named as its port (CNSHA "Shanghai"), as the sea pickers name it.
 */
async function placeLookup(codes: string[], names: { name: string; countryCode?: string; subdivision?: string }[]): Promise<{ byCode: OceanPlace[]; candidates: OceanPlace[][] }> {
  const byCode: OceanPlace[] = [];
  const candidates: OceanPlace[][] = [];
  for (let i = 0; i < Math.max(codes.length, names.length); i += LOOKUP_BATCH) {
    const answer = await auth.placeLookup({ codes: codes.slice(i, i + LOOKUP_BATCH), names: names.slice(i, i + LOOKUP_BATCH), sea: true });
    byCode.push(...answer.byCode);
    candidates.push(...answer.candidates);
  }
  return { byCode, candidates };
}

const isLocode = (text: string) => /^[A-Z]{2}[A-Z0-9]{3}$/.test(text);

// A port a user picked or left out before, with the country that file named with it. `own`: on the
// very version read again, whose file is the same.
type PortPick = OceanPick & { own?: boolean };
/** By side and name, the surest first. */
type Picks = Map<string, PortPick[]>;

/**
 * Whether a pick is of the port a file now names: the same name can be another country's port
 * ("Tripoli" of Lebanon and of Libya), or another state's ("Portland"). `places` has the picked places.
 */
function isPickOf(pick: PortPick, need: PortNeed, places: Map<string, OceanPlace>): boolean {
  if (pick.own) return true;
  const { state, countryHint } = need;
  const place = pick.code ? places.get(pick.code) : undefined;
  if (state && place?.countryCode === state.countryCode && place.subdivisionName && place.subdivisionName !== state.name) return false;
  const named = countriesFor([...(state ? [state.countryCode] : []), ...(countryHint ? [countryHint] : [])]);
  // The file names the port as the one before did: picked knowing it, whatever the country of the place ("San Juan, US").
  if (countryHint && !state && pick.countryHint === countryHint) return true;
  const allowed = named.length ? named : countriesFor(need.countries);
  if (pick.countryHint && allowed.length && !allowed.some((c) => countriesFor([pick.countryHint!]).includes(c))) return false;
  return !pick.code || !named.length || named.includes(pick.code.slice(0, 2));
}

/** The pick each port name takes over; none when it was of another country's or state's port. */
async function pickFor(needs: PortNeed[], picks: Picks): Promise<Map<PortNeed, PortPick>> {
  const picksOfNeed = (need: PortNeed) => picks.get(portKey(need.side, need.name)) ?? [];
  // Only a state needs the place looked up: a code says its country.
  const codes = needs.filter((n) => n.state).flatMap((n) => picksOfNeed(n).flatMap((p) => (p.code && !p.own ? [p.code] : [])));
  const places = new Map(codes.length ? (await placeLookup([...new Set(codes)], [])).byCode.map((p) => [p.code, p]) : []);
  return new Map(
    needs.flatMap((need): [PortNeed, PortPick][] => {
      const pick = picksOfNeed(need).find((p) => isPickOf(p, need, places));
      return pick ? [[need, pick]] : [];
    }),
  );
}

/**
 * What every port name of the file means. A name a user picked or left out on this tariff before
 * keeps that (isPickOf); one the tariff's own port codes name ("HAM") takes that code when the place list has
 * it, in the country the file names with it; one the trade names otherwise than the place list
 * ("Antwerp") its port; the rest are looked up in the place list by name (its ways of writing) and
 * country or state - those the file names with it, else the countries of its table - and matched
 * when only one place can be meant; a UN/LOCODE written instead of a name is itself. Those left are
 * pending, with the places they could be. The answer is in the order asked.
 */
async function matchPorts(needs: PortNeed[], layout: OceanLayout, picks: Picks): Promise<OceanPort[]> {
  const picked = await pickFor(needs, picks);
  const asked = needs
    .filter((need) => !picked.has(need))
    .map((need) => {
      const { written, state, countryHint } = need;
      const where = { country: countryHint, state, countries: need.countries };
      const hinted = [...new Set([...(state ? [state.countryCode] : []), ...(countryHint ? countriesFor([countryHint]) : [])])];
      const inHinted = (code: string) => !hinted.length || hinted.includes(code.slice(0, 2));
      const own = portCodeFor(written, layout.portCodes);
      // The codes it can be before its name is looked up, the surest first.
      const sure = [own && inHinted(own) ? own : null, namedPortCode(written, where)].filter((c): c is string => c !== null);
      const asCode = isLocode(written) && inHinted(written) ? written : null;
      const short = isShortCode(written);
      // A short code's likely places: that code in the countries it can be in. Offered, never taken.
      const likely = short ? countriesFor(hinted.length ? hinted : need.countries).map((c) => `${c}${written}`) : [];
      const queries = short
        ? []
        : nameVariants(written).flatMap((name): { name: string; countryCode?: string; subdivision?: string }[] => [
            ...(state ? [{ name, countryCode: state.countryCode, subdivision: state.name }] : []),
            ...(countryHint ? countriesFor([countryHint]).map((countryCode) => ({ name, countryCode })) : state ? [] : [{ name }]),
          ]);
      return { need, where, sure, asCode, likely, queries };
    });
  const codes = [...new Set(asked.flatMap((a) => [...a.sure, ...(a.asCode ? [a.asCode] : []), ...a.likely]))];
  const { byCode, candidates } = await placeLookup(codes, asked.flatMap((a) => a.queries));
  const known = new Map(byCode.map((p) => [p.code, p]));

  const answers = new Map<PortNeed, OceanPort>();
  let at = 0;
  for (const { need, where, sure, asCode, likely, queries } of asked) {
    const found = [...new Map(queries.flatMap((_, i) => candidates[at + i] ?? []).map((p) => [p.code, p])).values()];
    at += queries.length;
    const code = sure.find((c) => known.has(c)) ?? placeWhere(need.written, where, found)?.code ?? (asCode && !found.length && known.has(asCode) ? asCode : null);
    // Two letters that may be a state name a country only once the place is known.
    const countryHint = !need.state || need.countryHint === need.state.countryCode ? need.countryHint : (code?.slice(0, 2) ?? null);
    const allowed = countriesFor(need.countryHint ? [need.countryHint] : need.countries);
    const ranked = [...likely.flatMap((c) => known.get(c) ?? []), ...found].sort((a, b) => Number(!allowed.includes(a.countryCode)) - Number(!allowed.includes(b.countryCode)));
    answers.set(need, {
      side: need.side,
      name: need.name,
      countryHint,
      code,
      status: code ? "matched" : "pending",
      candidates: code ? [] : ranked.slice(0, MAX_CANDIDATES).map(candidateShown),
    });
  }
  return needs.map((need) => {
    const pick = picked.get(need);
    return pick ? { side: need.side, name: need.name, countryHint: need.countryHint, code: pick.code, status: pick.status, candidates: [] } : answers.get(need)!;
  });
}

/**
 * Which names standing between a port and its country are ports of that country themselves, by the
 * tariff's codes and the place list: "Shanghai" in "Ningbo, Shanghai, China". Not the province the
 * port is in, which can be a town elsewhere too ("Qingdao, Shandong, China").
 */
async function portsAmong(tokens: PortToken[], layout: OceanLayout): Promise<IsPort> {
  const needOf = (name: string, t: PortToken): PortNeed => ({ side: "pod", name, written: name, countryHint: t.country, ...(t.state ? { state: t.state } : {}), countries: [] });
  const once = [...new Map(tokens.map((t) => [JSON.stringify([t.name, t.country, t.state?.name, t.left]), t])).values()];
  const asked = once.flatMap((t) => [needOf(t.name, t), ...t.left!.map((name) => needOf(name, t))]);
  const read = await matchPorts(asked, layout, new Map());
  const codes = [...new Set(read.flatMap((p) => p.code ?? []))];
  const regions = new Map(codes.length ? (await placeLookup(codes, [])).byCode.map((p) => [p.code, ` ${fold(p.subdivisionName ?? "")} `]) : []);
  const ports = new Set<string>();
  let at = 0;
  for (const t of once) {
    const region = regions.get(read[at++]!.code ?? "") ?? "";
    for (const name of t.left!) {
      const port = read[at++]!;
      // A name several places of the country have is a port to pick, not an address.
      const known = port.code !== null || port.candidates.some((c) => placeFor(name, [], [c]));
      if (known && !region.includes(` ${fold(name)} `)) ports.add(`${t.name}|${name}`);
    }
  }
  return (head, name) => ports.has(`${head}|${name}`);
}

// The file by the layout, with each port of a list before one country ("Ningbo, Shanghai, China") read as one.
async function convertPorts(sheets: Sheet[], layout: OceanLayout) {
  const read = convertOcean(sheets, layout);
  return read.leftOut.length ? convertOcean(sheets, layout, await portsAmong(read.leftOut, layout)) : read;
}

/** The codes among `codes` the place list does not have. */
async function unknownCodes(codes: string[]): Promise<Set<string>> {
  const asked = [...new Set(codes)];
  if (!asked.length) return new Set();
  const known = new Set((await placeLookup(asked, [])).byCode.map((p) => p.code));
  return new Set(asked.filter((c) => !known.has(c)));
}

const PORT_LIMITS = ["ports", "exceptPorts"] as const satisfies readonly SurchargeLimit[];

/**
 * The AI's layout with its port codes checked against the place list: a port code that is no place
 * is left out (its name is then looked up), and the ports a surcharge is limited to are its codes,
 * those written by name matched as the file's ports are. A name that cannot be matched stays noted
 * in the surcharge's name, which stops the approval (surchargeFindings).
 */
async function withKnownPorts(layout: OceanLayout): Promise<OceanLayout> {
  const unknown = await unknownCodes([...Object.values(layout.portCodes), ...layout.surcharges.flatMap((s) => [...s.ports, ...s.exceptPorts])]);
  const portCodes = Object.fromEntries(Object.entries(layout.portCodes).filter(([, code]) => !unknown.has(code)));
  const asked: { surcharge: number; key: (typeof PORT_LIMITS)[number]; text: string; need: PortNeed | null }[] = [];
  layout.surcharges.forEach((s, surcharge) => {
    const { unread } = surchargeLimits(s.name);
    const countries = [...new Set((s.tables.length ? s.tables.map((i) => layout.tables[i]!) : layout.tables).flatMap((t) => t.podCountries))];
    for (const key of PORT_LIMITS) {
      for (const text of [...s[key].filter((c) => unknown.has(c)), ...(unread[key] ?? [])]) {
        const [token, ...more] = splitPorts(text);
        const need = token && !more.length && !token.left ? { side: "pod" as const, name: text, written: token.name, countryHint: token.country, state: token.state, countries } : null;
        asked.push({ surcharge, key, text, need });
      }
    }
  });
  const ports = await matchPorts(asked.flatMap((a) => a.need ?? []), { ...layout, portCodes }, new Map());
  let at = 0;
  const read = asked.map((a) => ({ ...a, code: a.need ? ports[at++]!.code : null }));
  const surcharges = layout.surcharges.map((s, i) => {
    const mine = read.filter((a) => a.surcharge === i);
    if (!mine.length) return s;
    const { name, unread } = surchargeLimits(s.name);
    const limits = { ports: s.ports, exceptPorts: s.exceptPorts };
    for (const key of PORT_LIMITS) {
      const of = mine.filter((a) => a.key === key);
      limits[key] = [...new Set([...s[key].filter((c) => !unknown.has(c)), ...of.flatMap((a) => a.code ?? [])])];
      unread[key] = of.filter((a) => !a.code).map((a) => a.text);
    }
    return { ...s, ...limits, name: nameWithLimits(name, unread) };
  });
  return { ...layout, portCodes, surcharges };
}

/** Refuses a layout a user corrected that names port codes the place list does not have, saying which and where. */
async function requireKnownPorts(layout: OceanLayout): Promise<void> {
  const named = [
    ...Object.entries(layout.portCodes).map(([written, code]) => ({ code, where: `Port codes: ${written}` })),
    ...layout.surcharges.flatMap((s, i) => PORT_LIMITS.flatMap((key) => s[key].map((code) => ({ code, where: oceanFieldName(["surcharges", i, key])! })))),
  ];
  const unknown = await unknownCodes(named.map((n) => n.code));
  const wrong = named.filter((n) => unknown.has(n.code)).map((n) => `${n.code} (${n.where})`);
  if (wrong.length) {
    const listed = `${wrong.slice(0, 10).join(", ")}${wrong.length > 10 ? ` and ${wrong.length - 10} more` : ""}`;
    throw APIError.invalidArgument(`The tariff layout is not usable: not in the UN/LOCODE place list: ${listed}`);
  }
}

// The findings of the surcharge rules: a limit that was not read as codes stops the approval, or the
// surcharge would be charged on every quote; one that leaves no country is never charged.
function surchargeFindings(layout: OceanLayout): TariffFinding[] {
  const findings: TariffFinding[] = [];
  const unread = layout.surcharges.filter((s) => Object.keys(surchargeLimits(s.name).unread).length);
  if (unread.length) {
    findings.push({
      level: "error",
      code: "surcharge_limit",
      message: `A surcharge is limited to ports or countries that were not recognised: ${unread.map((s) => s.name).join(", ")}. Set them in the surcharge as codes and take the note in square brackets out of its name; as it is, it would be charged everywhere.`,
      count: unread.length,
      rows: [],
    });
  }
  const never = layout.surcharges.filter((s) => (s.countries.length && s.countries.every((c) => s.exceptCountries.includes(c))) || (s.ports.length && s.ports.every((p) => s.exceptPorts.includes(p))));
  if (never.length) {
    findings.push({
      level: "warning",
      code: "surcharge_never",
      message: `A surcharge is only for the places it is also not for, so it is never charged: ${never.map((s) => s.name).join(", ")}`,
      count: never.length,
      rows: [],
    });
  }
  return findings;
}

const namesUnmatched = (pending: number) => (pending === 1 ? "1 port name is not matched to a place yet: pick it" : `${pending} port names are not matched to a place yet: pick each one`);

// The finding of the port names still to match: an error, as approval waits for them.
const portsPending = (pending: number): TariffFinding => ({
  level: "error",
  code: "ports_pending",
  message: `${namesUnmatched(pending)} (or leave it out) before approving`,
  count: pending,
  rows: [],
});

// Errors first, as the converter lists them: they are what stops an approval.
const inOrder = (findings: TariffFinding[]) => [...findings].sort((a, b) => Number(b.level === "error") - Number(a.level === "error"));

/**
 * A draft's findings after a port is picked: the "ports pending" one follows what is left to pick, every
 * other one (errors included) stays as stored.
 */
export function findingsAfterPick(stored: TariffFinding[], pending: number): { findings: TariffFinding[]; totals: { errors: number; warnings: number } } {
  const others = stored.filter((f) => f.code !== "ports_pending");
  const findings = inOrder(pending ? [...others, portsPending(pending)] : others);
  return { findings, totals: findingTotals(findings) };
}

/**
 * The rows of a sheet kept to set the layout up by hand: the first ones, and below them the first
 * rows of each table on the sheet and those using a column no row above does, so a table further
 * down can be corrected too.
 */
function previewOf(sheet: Sheet, layout: OceanLayout): SheetPreview {
  const preview = sheetPreview(sheet, PREVIEW_ROWS);
  const shown = new Set(preview.rows.map((r) => r.rowNo));
  const columns = new Set([...shown].flatMap((rowNo) => Object.keys(sheet.rows.get(rowNo)!)));
  const ofTables = new Set(layout.tables.filter((t) => t.sheet === sheet.name).flatMap((t) => [t.headerRow, t.firstDataRow, t.firstDataRow + 1]));
  const more = new Map<number, Record<ColumnLetter, CellValue>>();
  for (const [rowNo, cells] of [...sheet.rows.entries()].sort(([a], [b]) => a - b)) {
    if (more.size >= PREVIEW_ROWS) break;
    const added = Object.keys(cells).filter((c) => !columns.has(c));
    if (shown.has(rowNo) || (!added.length && !ofTables.has(rowNo))) continue;
    added.forEach((c) => columns.add(c));
    more.set(rowNo, cells);
  }
  return more.size ? { ...preview, rows: [...preview.rows, ...sheetPreview({ ...sheet, rows: more }, PREVIEW_ROWS).rows] } : preview;
}

// What a layout reads from the file, with its ports matched, and what a draft is saved with besides it.
async function convertDraft(sheets: Sheet[], layout: OceanLayout, picks: Picks, more: TariffFinding[] = []): Promise<{ data: OceanData; fields: ReadFields }> {
  const problem = oceanLayoutProblem(layout, sheets);
  const read = problem ? { rates: [], ports: [], findings: [unusableLayout(problem)] } : await convertPorts(sheets, layout);
  const ports = await matchPorts(read.ports, layout, picks);
  const pending = ports.filter((p) => p.status === "pending").length;
  const findings = inOrder([...more, ...read.findings, ...surchargeFindings(layout), ...(pending ? [portsPending(pending)] : [])]);
  // A version's currency as listed: its prices' currencies together.
  const currency = [...new Set(read.rates.flatMap((r) => [r.currency, ...Object.values(r.currencies ?? {})]))].join("/") || "USD";
  const preview: SheetPreview[] = sheets.map((s) => previewOf(s, layout));
  return { data: { rates: read.rates, ports }, fields: readFields({ layout, currency, findings, rowCount: read.rates.length }, preview) };
}

/** Why the prices of a shipping line held in the Customer Database are not offered, in words. */
function heldBecause(s: SupplierCompany): string {
  if (!s.inUse) return 'is marked "Not in use" in the Customer Database';
  return s.approvalStatus === "pending" ? "is waiting for approval in the Customer Database" : "was declined in the Customer Database";
}

const lineOf = (s: SupplierTariffs, day: string): ShippingLineItem => ({
  ...supplierGlance(s, day),
  directions: RAIL_DIRECTIONS.filter((d) => s.tariffs.some((t) => t.directions.includes(d))),
});

// The picks of a tariff's versions as the next reading takes them over: those of the version read again
// (`versionId`) before the others', the newest first.
async function picksOf(companyId: string, tariffId: string | null, versionId?: string): Promise<Picks> {
  const picks: Picks = new Map();
  if (!tariffId) return picks;
  const own = versionId ? (await tariffRepository.oceanPorts(companyId, versionId)).filter((p) => p.status === "manual" || p.status === "skipped") : [];
  for (const p of [...own.map((p) => ({ ...p, own: true })), ...(await tariffRepository.oceanPicks(companyId, tariffId))]) {
    const key = portKey(p.side, p.name);
    picks.set(key, [...(picks.get(key) ?? []), p]);
  }
  return picks;
}

class OceanTariffService {
  /** The shipping lines with their tariffs at a glance, by company name. */
  async lines(companyId: string): Promise<ShippingLineItem[]> {
    const today = businessToday();
    return (await supplierTariffs(companyId, "ocean")).map((s) => lineOf(s, today));
  }

  /** One shipping line with all its tariffs and their versions. */
  async line(companyId: string, customerId: string): Promise<ShippingLineDetail> {
    const [found] = await supplierTariffs(companyId, "ocean", [customerId]);
    if (!found) throw APIError.notFound("This company is not a shipping line in the Customer Database");
    const changes = await changesOf(companyId, found.tariffs.map((t) => t.id));
    return {
      line: lineOf(found, businessToday()),
      tariffs: found.tariffs.map((t) => ({
        id: t.id,
        name: t.name,
        supplierCustomerId: t.supplierCustomerId,
        directions: t.directions,
        versions: found.versions.filter((v) => v.tariffId === t.id).map(summaryOf),
        updatedAt: iso(t.updatedAt),
        changes: changes.get(t.id) ?? [],
      })),
    };
  }

  /** Reads an uploaded rate document into a new draft: the AI reads where each part is, the code every rate and port. */
  async upload(actor: Actor, req: OceanUpload): Promise<OceanTariffVersionDetail> {
    const file = uploadedFile(req);
    const target = await uploadTarget(actor.companyID, "ocean", req.supplierCustomerId, req.tariffId);
    const { supplier, tariff } = target;
    // Checked before the AI is asked: a new tariff cannot be saved without them.
    const directions = tariff ? null : chosenDirections(req.directions);
    await refuseSameFile(actor.companyID, target, file, req.allowSameFile);

    const sheets = await sheetsOf(file.bytes, file.fileName, { hidden: true });
    const previous = (tariff?.layout ?? null) as OceanLayout | null;
    const layout = await withKnownPorts(await readOceanLayout(sheets, previous));
    const { data, fields } = await convertDraft(sheets, layout, await picksOf(actor.companyID, tariff?.id ?? null), sheetsNotShown(sheets));
    const versionId = await saveDraft(
      actor,
      file,
      tariff ? { tariffId: tariff.id } : { supplierCustomerId: supplier.id, mode: "ocean", name: layout.name, ports: [], directions: directions! },
      { ...fields, layoutSource: previous ? "remembered" : "ai" },
      data,
      { allowSameFile: req.allowSameFile },
    );
    return this.version(actor.companyID, versionId);
  }

  /** A version with its layout, findings, the first rows of the file, and its port names. */
  async version(companyId: string, versionId: string): Promise<OceanTariffVersionDetail> {
    const { v, t } = await versionOfMode(companyId, versionId, "ocean");
    const [[supplier], ports, changes] = await Promise.all([
      suppliersOf("ocean", [t.supplierCustomerId]),
      tariffRepository.oceanPorts(companyId, v.id),
      changesOf(companyId, [t.id]),
    ]);
    return {
      ...summaryOf(v),
      tariff: { id: t.id, name: t.name, supplierCustomerId: t.supplierCustomerId, supplierName: supplier?.companyName ?? "", directions: t.directions },
      layout: layoutOf(v),
      findings: v.findings,
      preview: v.preview,
      ports: ports.map(portOf),
      pendingPorts: ports.filter((p) => p.status === "pending").length,
      changes: changes.get(t.id) ?? [],
    };
  }

  /** A page of a version's rates, searched by port and transshipment port, of one table when named. */
  async rates(companyId: string, versionId: string, filter: { search?: string; table?: number; offset: number; limit: number }): Promise<OceanRatePage> {
    const { v } = await versionOfMode(companyId, versionId, "ocean");
    const { rows, total } = await tariffRepository.oceanRates(companyId, v.id, filter);
    return {
      rates: rows.map((r) => ({
        id: r.id,
        table: r.tableNo,
        rowNo: r.rowNo,
        polName: r.polName,
        polCode: r.polCode,
        podName: r.podName,
        podCode: r.podCode,
        via: r.via,
        currency: r.currency,
        prices: Object.fromEntries(Object.entries(r.prices).filter((e): e is [string, number] => e[1] !== undefined)),
        ...(r.currencies ? { currencies: r.currencies } : {}),
        note: r.note,
      })),
      total,
    };
  }

  /** Reads a draft's file again with a corrected layout; its rates, ports and findings are replaced, the ports a user picked kept. */
  async relayout(actor: Actor, versionId: string, input: OceanLayout, seenAt?: string): Promise<OceanTariffVersionDetail> {
    const layout = parseOceanLayout(input);
    const { v, t } = await versionOfMode(actor.companyID, versionId, "ocean");
    const sheets = await draftSheets(v, { hidden: true });
    await requireKnownPorts(layout);
    const { data, fields } = await convertDraft(sheets, layout, await picksOf(actor.companyID, t.id, v.id));
    await replaceDraft(actor, versionId, fields, data, seenAt);
    return this.version(actor.companyID, versionId);
  }

  /**
   * Sets what a port name of a draft means: a place a user picked (it must be in the place list),
   * or none, which leaves its rates out. The tariff's next versions take the pick over.
   */
  async setPort(companyId: string, versionId: string, req: { side: "pol" | "pod"; name: string; code: string | null }): Promise<OceanTariffVersionDetail> {
    const { v } = await versionOfMode(companyId, versionId, "ocean");
    if (v.status !== "draft") throw APIError.failedPrecondition(PORTS_OF_DRAFT_ONLY);
    const code = req.code?.trim().toUpperCase() || null;
    if (code) {
      if (!isLocode(code)) throw APIError.invalidArgument(`${code.slice(0, 20)}${code.length > 20 ? "…" : ""} is not a UN/LOCODE, e.g. DEHAM`);
      const { byCode } = await auth.placeLookup({ codes: [code], names: [] });
      if (!byCode.length) throw APIError.invalidArgument(`${code} is not a place of the UN/LOCODE list`);
    }
    // Written with the pick, from the findings stored when the version is locked (not those read above,
    // before the place list was asked): a relayout meanwhile keeps its own.
    const picked = await tariffRepository.setOceanPort(companyId, v.id, req.side, req.name, code, findingsAfterPick);
    if (!picked.ok) {
      // A version approved or thrown away since it was read above.
      if (picked.reason === "not_draft") throw APIError.failedPrecondition(PORTS_OF_DRAFT_ONLY);
      throw APIError.notFound("This version has no such port name");
    }
    return this.version(companyId, versionId);
  }

  /** Approves a draft without errors and with every port matched: it prices from its start date, earlier versions give way. */
  async approve(actor: Actor, versionId: string, seenAt?: string): Promise<OceanTariffVersionDetail> {
    const { v } = await versionOfMode(actor.companyID, versionId, "ocean");
    const pending = await tariffRepository.pendingOceanPorts(actor.companyID, v.id);
    if (pending) throw APIError.failedPrecondition(`${namesUnmatched(pending)}, or leave it out, first`);
    await approveVersion(actor, versionId, seenAt);
    return this.version(actor.companyID, versionId);
  }

  /** Changes an approved version's dates (it must not overlap another active version of the tariff). */
  async setDates(actor: Actor, versionId: string, dates: VersionDates, seenAt?: string): Promise<OceanTariffVersionDetail> {
    await changeVersionDates(actor, versionId, "ocean", dates, seenAt);
    return this.version(actor.companyID, versionId);
  }

  /** Throws a draft away; the file stays in storage with the soft-deleted version. */
  async discard(companyId: string, versionId: string, seenAt?: string): Promise<void> {
    await discardVersion(companyId, versionId, "ocean", seenAt);
  }

  /** The file a version was read from. */
  async source(companyId: string, versionId: string): Promise<TariffFile> {
    return sourceFile(companyId, versionId, "ocean");
  }

  /** Changes a tariff's name and directions; its versions and rates stay as they are. */
  async update(actor: Actor, tariffId: string, req: { name: string; directions: RailDirection[] }, seenAt?: string): Promise<OceanTariffFields> {
    const name = tariffName(req.name);
    const directions = chosenDirections(req.directions);
    const row = await updateTariff(actor, tariffId, "ocean", { name, directions }, seenAt);
    return { id: row.id, name: row.name, directions: row.directions };
  }

  /**
   * Every way the approved ocean tariffs valid on the day, for the direction, take the quote's
   * containers to the port of discharge - from its port of loading, or from every one when compared
   * - each with its freight and the surcharges that apply. A rate without a price for one of the
   * containers is left out; the notes say why and name the fees only charged on a manual booking.
   */
  async offers(companyId: string, req: OceanOffersQuery): Promise<OceanOffersResult> {
    if (!RAIL_DIRECTIONS.includes(req.direction)) throw APIError.invalidArgument("The direction is import or export");
    if (!isRealYmd(req.date)) throw APIError.invalidArgument("The date must be a day YYYY-MM-DD");
    const polCode = req.polCode.trim().toUpperCase();
    const podCode = req.podCode.trim().toUpperCase();
    if (!isLocode(podCode) || (!req.comparePols && !isLocode(polCode))) {
      throw APIError.invalidArgument("Choose the Port of Loading and Port of Discharge (UN/LOCODE places)");
    }
    if (!req.containers.length) throw APIError.invalidArgument("Add the containers in Cargo details first");
    if (req.containers.length > MAX_CONTAINER_LINES) throw APIError.invalidArgument(`At most ${MAX_CONTAINER_LINES} container lines are priced at once`);
    if (req.containers.some((c) => !Number.isInteger(c.qty) || c.qty < 1 || c.qty > 999)) throw APIError.invalidArgument("A number of containers must be 1 to 999");

    const notes: string[] = [];
    const containers: OceanContainer[] = [];
    const special = new Set<string>();
    req.containers.forEach((c, index) => {
      const equipment = oceanEquipmentOf(c.type);
      if (equipment) containers.push({ type: c.type, qty: c.qty, equipment, index });
      else special.add(c.type);
    });
    for (const type of special) notes.push(`${type} is not in the shipping lines' tariffs (special equipment is priced individually)`);
    if (!containers.length) return { offers: [], notes, refusals: [], refused: null };

    const candidates = await tariffRepository.oceanCandidates(companyId, req.direction, req.date);
    const versions = new Map(candidates.map((c) => [c.version.id, c]));
    const rates = await tariffRepository.oceanRoute(companyId, [...versions.keys()], podCode, req.comparePols ? null : polCode);
    const { offering, held } = await offeringSuppliers("ocean", [...new Set(candidates.map((c) => c.tariff.supplierCustomerId))]);
    const names = new Map(offering.map((l) => [l.id, l]));
    const heldBy = new Map(held.map((l) => [l.id, l]));

    const offers: OceanOffer[] = [];
    const manual = new Set<string>();
    const refusals = new Map<string, string>();
    let unpriced = 0;
    for (const rate of rates) {
      const candidate = versions.get(rate.versionId)!;
      const line = names.get(candidate.tariff.supplierCustomerId);
      if (line === undefined) {
        const supplier = heldBy.get(candidate.tariff.supplierCustomerId);
        if (supplier && !refusals.has(candidate.tariff.id)) {
          refusals.set(candidate.tariff.id, `${supplier.companyName} ${heldBecause(supplier)}`);
          notes.push(`${supplier.companyName} (${candidate.tariff.name}): not offered, as the shipping line ${heldBecause(supplier)}`);
        }
        continue;
      }
      const supplierName = line.companyName;
      const layout = layoutOf(candidate.version);
      const offer = rateOffer(rate, containers, layout.surcharges, { table: rate.tableNo, podCode, dangerous: req.dangerous });
      if (!offer.ok) {
        unpriced += 1;
        continue;
      }
      offer.manual.forEach((m) => manual.add(m));
      offers.push({
        rateId: rate.id,
        versionId: candidate.version.id,
        versionNo: candidate.version.versionNo,
        tariffId: candidate.tariff.id,
        tariffName: candidate.tariff.name,
        supplierCustomerId: candidate.tariff.supplierCustomerId,
        supplierName,
        supplierRating: line.rating,
        validTo: candidate.version.validTo,
        tableLabel: layout.tables[rate.tableNo]?.label ?? "",
        polCode: rate.polCode ?? "",
        polName: rate.polName,
        podCode,
        podName: rate.podName,
        via: rate.via,
        note: rate.note,
        currency: offer.currency,
        lines: offer.lines,
        freight: offer.freight,
        surcharges: offer.surcharges,
        totals: offer.totals,
      });
    }
    // Cheapest first; at the same price the better rated line, then by name, so the order is the same every time.
    offers.sort((a, b) => a.totals[0]!.amount - b.totals[0]!.amount || ratingRank(b.supplierRating) - ratingRank(a.supplierRating) || a.supplierName.localeCompare(b.supplierName));
    if (unpriced) notes.push(`${unpriced} ${unpriced === 1 ? "rate has" : "rates have"} no price for one of the containers and ${unpriced === 1 ? "is" : "are"} left out`);
    if (manual.size) notes.push(`Only on a booking or B/L made by hand, not added: ${[...manual].join(", ")}`);
    if (offers.length) notes.push("Origin and destination local charges are not included: see the shipping line's own tariff");
    if (!candidates.length) notes.push(`No approved ${req.direction} tariff of a shipping line is valid on ${showDay(req.date)}`);
    return { offers, notes, refusals: [...refusals].map(([tariffId, reason]) => ({ tariffId, reason })), refused: offers.length ? null : ([...refusals.values()][0] ?? null) };
  }
}

export const oceanTariffService = new OceanTariffService();
