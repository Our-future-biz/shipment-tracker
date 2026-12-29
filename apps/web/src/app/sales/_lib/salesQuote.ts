import type { interfaces } from "@/lib/api/client";
import { downloadCsv } from "@/lib/csv";
import type { ExchangeRates } from "@/lib/exchangeRates";
import { fmtMoney, roundCents } from "@/lib/money";
import type { ChargeBasis, SalesQuoteData, CostLine, PackageLine, QuoteContainerLine, TimelineEntry } from "./types";
import { containerType, teuForType } from "@/lib/cargo";
import { AIR_DIVISOR, chargeableKg, isAirFreight } from "@/lib/chargeBasis";
import { buyingBasis, withBuyingTerms } from "./costPairs";
import { businessDay, businessToday, formatDate } from "@/lib/date";
import { alignIds, mergeLines } from "./rebaseLines";
import { FX_DRAFT_STATUSES, PRICING_CLOSED_STATUSES, PRICING_KEYS, PROTECTED_KEYS, QUOTE_STATUS_MAP, type QuoteStatus } from "./types";
import { serviceTypeLabel } from "@/lib/quoteFreightMode";

// A sales quote as the lists, reports and pickers work with it: its document, and next to it what
// the server keeps and works out about the quote. Those facts are read from here and not from the
// document's own copies of them (data.quoteStatus, data.validUntil, data.salesOwner): the copies
// cannot say "expired" and know the owner only as text.
export type SalesQuote = Pick<
  interfaces.SalesQuoteItem,
  "quoteNumber" | "createdAt" | "updatedAt" | "ownerUserId" | "ownerName" | "sentAt" | "validUntil" | "lastContactAt" | "followUpDue" | "shipmentId" | "shipmentJobNumber"
> & {
  /** When the quote first went to the customer; null for one never sent (or sent before the date was kept). Optional: older callers build quotes without it. */
  firstSentAt?: string | null;
  /** The version of `data` as the server stores it. Optional: older callers build quotes without it. */
  dataVersion?: number;
  data: SalesQuoteData;
  /** The status to show: "expired" for a Quoted or Feedback quote whose validity has passed. */
  status: QuoteStatus;
  /** The status as stored - what an expired quote still is underneath. */
  storedStatus: QuoteStatus;
  /** The statuses the quote may be set to now. */
  allowedTransitions: QuoteStatus[];
  /** Why the quote can't go out now, in the server's words (SalesQuoteItem); null when nothing stops it. Optional: older callers build quotes without them. */
  sendBlocked?: string | null;
  /** Whether the signed-in user may change the quote, and why not. */
  canEdit?: boolean;
  editBlockedReason?: string;
};

export function asData(d: unknown): SalesQuoteData {
  if (!d || typeof d !== "object" || Array.isArray(d)) return {};
  const data = d as SalesQuoteData;
  // A cost line stored without its charge type (written straight to the API, never from a screen)
  // reads as one with none: every screen takes a line's type for text, and the quote page fell over
  // on it (SAL#31). Only such a document is copied; any other is the stored object itself.
  const typed = (lines: unknown) => !Array.isArray(lines) || lines.every((l) => l && typeof l === "object" && typeof (l as CostLine).type === "string");
  if (typed(data.buyingLines) && typed(data.sellingLines)) return data;
  const fix = (lines: CostLine[]) => lines.filter((l) => l && typeof l === "object").map((l) => (typeof l.type === "string" ? l : { ...l, type: "" }));
  return {
    ...data,
    ...(Array.isArray(data.buyingLines) ? { buyingLines: fix(data.buyingLines) } : {}),
    ...(Array.isArray(data.sellingLines) ? { sellingLines: fix(data.sellingLines) } : {}),
  };
}

/**
 * What the user changed in `draft` against the stored document it was based on: every key the
 * user may edit whose value differs. Re-applied on top of a newer stored version after a conflict.
 */
export function unsavedChanges(base: SalesQuoteData, draft: SalesQuoteData): Partial<SalesQuoteData> {
  const own = stripProtected(draft);
  const keys = new Set([...Object.keys(stripProtected(base)), ...Object.keys(own)]) as Set<keyof SalesQuoteData>;
  const changed: Partial<SalesQuoteData> = {};
  for (const key of keys) {
    if (JSON.stringify(own[key]) !== JSON.stringify(base[key])) Object.assign(changed, { [key]: own[key] });
  }
  return changed;
}

// A line's value without its key order: the server hands lines back with their keys sorted (jsonb), the
// page keeps them in the order it wrote them, so comparing JSON text called every line "changed here"
// and Re-apply took this tab's whole list over the other tab's lines (SAL-0759, checked in the app).
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => sameValue(x, b[i]));
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    const ra = a as Record<string, unknown>;
    const rb = b as Record<string, unknown>;
    // A key holding undefined is the same as no key (JSON drops it).
    const keys = new Set([...Object.keys(ra), ...Object.keys(rb)]);
    return [...keys].every((k) => sameValue(ra[k], rb[k]));
  }
  return false;
}

const LIST_LABELS: Readonly<Record<string, string>> = { buyingLines: "Buying", sellingLines: "Selling", containers: "Containers", packages: "Packages" };
/** A field of the quote's document in words: "customerName" → "customer name". */
export const fieldLabel = (key: string): string => LIST_LABELS[key] ?? key.replace(/([A-Z])/g, " $1").toLowerCase();

/**
 * The kept-aside changes (`changes`, made against `base`) as they go on top of `latest`, the newer
 * stored version: a list of lines (buying, selling, containers, packages) changed here is re-applied
 * line by line (mergeLines) - only the lines changed, added or removed here are, every other line stays
 * as `latest` has it - so a line changed only in the other tab (an 11 % profit on the ocean freight)
 * is not put back as this page had it (SAL-0759), nor one a colleague added dropped (SA30-5050).
 * Every other key goes on as it was changed here. `both` names what the two sides changed
 * differently, for the user to look at: it is now as this page had it. `kept` names the lines removed
 * here that stay, as a colleague changed them meanwhile; `twice` those both sides added under one name.
 */
export function rebaseChanges(base: SalesQuoteData, changes: Partial<SalesQuoteData>, latest: SalesQuoteData): { patch: Partial<SalesQuoteData>; both: string[]; kept: string[]; twice: string[] } {
  const patch: Record<string, unknown> = { ...changes };
  const both: string[] = [];
  const kept: string[] = [];
  const twice: string[] = [];
  // Listed as changed for the order of its keys only: it is as the colleague has it.
  const stored = base as Record<string, unknown>;
  for (const key of Object.keys(changes)) if (sameValue(patch[key], stored[key])) delete patch[key];
  const [was, own, now] = withSameIds(base, patch as Partial<SalesQuoteData>, latest);
  const listOf = (value: unknown) => (Array.isArray(value) ? (value as unknown[]) : value === undefined || value === null ? [] : null);
  for (const [key, mine] of Object.entries(own)) {
    const [before, here, theirs] = [listOf(was[key]), listOf(mine), listOf(now[key])];
    if (before && here && theirs && [was[key], mine, now[key]].some(Array.isArray)) {
      const merged = mergeLines(before, here, theirs, sameValue);
      patch[key] = merged.lines;
      const named = (name: string) => `${fieldLabel(key)}${name ? ` ${name}` : ""}`;
      both.push(...merged.both.map(named));
      kept.push(...merged.kept.map(named));
      twice.push(...merged.twice.map(named));
    } else if (!sameValue(now[key], was[key]) && !sameValue(now[key], mine)) {
      both.push(fieldLabel(key));
    }
  }
  return { patch: patch as Partial<SalesQuoteData>, both, kept, twice };
}

// The three versions with one id for each container line and one pairId for each buying line that both
// sides may have named since (alignIds), and what points at them on this side - the charges priced for
// some containers (containerLines), the selling lines - pointing at those.
function withSameIds(base: SalesQuoteData, changes: Partial<SalesQuoteData>, latest: SalesQuoteData): [Record<string, unknown>, Record<string, unknown>, Record<string, unknown>] {
  const [was, own, now] = [{ ...base }, { ...changes }, { ...latest }];
  if (Array.isArray(own.containers)) {
    const one = alignIds(was.containers ?? [], own.containers, now.containers ?? [], "id", sameValue);
    [was.containers, own.containers, now.containers] = [one.before, one.mine, one.theirs];
    const pointed = (lines: CostLine[]) =>
      lines.map((l) => (l.containerLines?.some((id) => one.renamed.has(id)) ? { ...l, containerLines: l.containerLines.map((id) => one.renamed.get(id) ?? id) } : l));
    if (Array.isArray(own.buyingLines)) own.buyingLines = pointed(own.buyingLines);
    if (Array.isArray(own.sellingLines)) own.sellingLines = pointed(own.sellingLines);
  }
  if (Array.isArray(own.buyingLines)) {
    const one = alignIds(was.buyingLines ?? [], own.buyingLines, now.buyingLines ?? [], "pairId", sameValue);
    [was.buyingLines, own.buyingLines, now.buyingLines] = [one.before, one.mine, one.theirs];
    if (Array.isArray(own.sellingLines)) {
      own.sellingLines = own.sellingLines.map((l) => (l.pairId && one.renamed.has(l.pairId) ? { ...l, pairId: one.renamed.get(l.pairId)! } : l));
    }
  }
  return [was, own, now] as [Record<string, unknown>, Record<string, unknown>, Record<string, unknown>];
}

export function toSalesQuote(item: interfaces.SalesQuoteItem): SalesQuote {
  return {
    quoteNumber: item.quoteNumber,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    dataVersion: item.dataVersion,
    data: asData(item.data),
    status: item.effectiveStatus,
    storedStatus: item.status,
    ownerUserId: item.ownerUserId,
    ownerName: item.ownerName,
    sentAt: item.sentAt,
    firstSentAt: item.firstSentAt,
    validUntil: item.validUntil,
    lastContactAt: item.lastContactAt,
    followUpDue: item.followUpDue,
    allowedTransitions: item.allowedTransitions,
    sendBlocked: item.sendBlocked,
    canEdit: item.permissions.canEdit,
    editBlockedReason: item.permissions.editBlockedReason,
    shipmentId: item.shipmentId,
    shipmentJobNumber: item.shipmentJobNumber,
  };
}

// What an edit may change of a quote: the patch without the keys only the server writes. Status,
// validity, owner and history have their own actions, so whatever brings such a key along - a
// copied quote, an imported inquiry - does not get it into the document.
export function stripProtected(patch: Partial<SalesQuoteData>): Partial<SalesQuoteData> {
  const own = { ...patch };
  for (const key of PROTECTED_KEYS) delete own[key];
  return own;
}

// The lines of a quote's history that record a change of status, oldest first. A line without a
// kind was written before kinds existed and is one of them. Only a line that names a status
// counts, as on the server (applyShipmentLinks in apps/api/services/quotes/utils/quoteLifecycle.utils.ts).
export function statusLines(data: SalesQuoteData): TimelineEntry[] {
  const { timeline } = data;
  if (!Array.isArray(timeline)) return [];
  return timeline.filter((entry) => entry && typeof entry === "object" && (!entry.kind || entry.kind === "status") && typeof entry.status === "string");
}

// The contacts with the customer recorded on a quote, newest first: who, when, and the note they
// left, if any. A recorded follow-up is one (applyFollowUp in
// apps/api/services/quotes/utils/quoteLifecycle.utils.ts), and so is a change to Feedback - the
// server starts the follow-up clock again on it too.
export function followUpLines(data: SalesQuoteData): TimelineEntry[] {
  const { timeline } = data;
  if (!Array.isArray(timeline)) return [];
  return timeline
    .filter((entry) => entry && typeof entry === "object" && typeof entry.at === "string" && (entry.kind === "follow_up" || isFeedbackLine(entry)))
    .reverse();
}

/** Whether a line of a quote's history is the change of its status to Feedback. */
export function isFeedbackLine(entry: TimelineEntry): boolean {
  return (!entry.kind || entry.kind === "status") && entry.status === "feedback";
}

// The reference of a sales quote - QCZ, the letters of its Freight Mode (AIR, LCL, FCL, BB, RAIL,
// ROAD; none without one), the day, that day's number, for a variant -2, -3, ... and for a revision
// -R1, -R2, ... - as the server gives them out (SALES_REFERENCE_PATTERN in apps/api/lib/salesReference.ts).
// The letters follow the Freight Mode while the quote is open, so references are compared without them.
const SALES_QUOTE_REF = /^QCZ(?:RAIL|ROAD|AIR|FCL|LCL|BB)?[0-9]{8}[0-9]{3,}(-[0-9]+)?(-R[0-9]+)?$/;
const LETTERED_REF = /^QCZ(?:RAIL|ROAD|AIR|FCL|LCL|BB)([0-9]{8})/;

/** A reference without the letters of its Freight Mode: QCZLCL20261109001-2 → QCZ20261109001-2. */
export const plainQuoteRef = (ref: string): string => ref.replace(LETTERED_REF, "QCZ$1");

/** Whether a text is the reference of a sales quote, and not a number of the old quotes module or anything else. */
export function isSalesQuoteRef(ref: string): boolean {
  return SALES_QUOTE_REF.test(ref);
}

// Duplicates branch off their base reference as QCZ…-2, -3, … and the revisions of a quote that
// was sent add -R1, -R2, … (to a variant: QCZ…-2-R1). Together they form a "family" (e.g. an AIR
// and a SEA option for one enquiry, and the prices sent for each) - read as the server reads them
// (baseReference and revisionRoot in apps/api/lib/salesReference.ts).

/** The quote a revision is counted from: QCZ…001-R2 revises QCZ…001, QCZ…001-2-R1 the variant QCZ…001-2. */
export function revisionRoot(ref: string): string {
  return ref.replace(/-R\d+$/, "");
}

/** The quote a variant or a revision branches off: QCZ…001-3, QCZ…001-R2 and QCZ…001-3-R1 belong to QCZ…001. */
export function baseRef(ref: string): string {
  return revisionRoot(ref).replace(/-\d+$/, "");
}

// A quote's place in its family: its variant (the base is 1), then its revision (the quote sent first is 0).
function familyOrder(ref: string, base: string): [variant: number, revision: number] {
  const root = revisionRoot(ref);
  const variant = root === base ? 1 : parseInt(root.slice(base.length + 1), 10) || 1;
  const revision = root === ref ? 0 : parseInt(ref.slice(root.length + 2), 10) || 0;
  return [variant, revision];
}

/** The family of `ref`, in order: each variant followed by its revisions. */
export function quoteFamily(quotes: SalesQuote[], ref: string): SalesQuote[] {
  // Without letters: the variants of one enquiry can be of different freight modes (an AIR and a SEA option).
  const base = plainQuoteRef(baseRef(ref));
  const order = (q: SalesQuote) => familyOrder(plainQuoteRef(q.quoteNumber), base);
  return quotes
    .filter((q) => plainQuoteRef(baseRef(q.quoteNumber)) === base)
    .sort((a, b) => {
      const [variantA, revisionA] = order(a);
      const [variantB, revisionB] = order(b);
      return variantA - variantB || revisionA - revisionB;
    });
}

/**
 * Whether the quote is a draft: never made Ready to Send nor sent, or a revision being worked on.
 * Its prices are still being put together, so an amount is changed without "Change this amount?"
 * (User Council S20).
 */
export function isDraftQuote(data: Pick<SalesQuoteData, "quoteStatus">): boolean {
  const status = data.quoteStatus ?? "draft";
  return status === "draft" || status === "revised";
}

/**
 * Whether a Won quote is the revision of a Won quote (`wonRevisionOf`, set by the server as it is
 * made): Won, yet its validity and its buying and selling stay open to change - as the server has
 * it (quoteDocument.utils isWonRevision).
 */
export function isWonRevision(status: QuoteStatus, data: Partial<SalesQuoteData>): boolean {
  return status === "won" && !!data.wonRevisionOf;
}

/**
 * Whether the quote stays as it went out, so the server refuses a save that changes it (its
 * pricingClosed): sent or decided, by the status as stored, and no revision of a Won quote.
 */
export function isClosedQuote(status: QuoteStatus, data: Partial<SalesQuoteData>): boolean {
  return PRICING_CLOSED_STATUSES.includes(status) && !isWonRevision(status, data);
}

/**
 * How a closed quote (isClosedQuote) is changed all the same, by what the server lets it be set to: by its
 * revision, or - a Lost one, which has none to make - set back to Draft; null when neither can be (a Replaced one).
 */
export function closedQuoteWayOut(allowedTransitions: readonly string[]): "revise" | "draft" | null {
  if (allowedTransitions.includes("revised")) return "revise";
  return allowedTransitions.includes("draft") ? "draft" : null;
}

/** Why nothing can be added to the quote picked for it (isClosedQuote), and what to do instead; null while it takes changes. */
export function closedQuoteText({ quoteNumber, status, storedStatus, data, allowedTransitions }: SalesQuote): string | null {
  if (!isClosedQuote(storedStatus, data)) return null;
  if (storedStatus === "replaced" && data.replacedBy) return `${quoteNumber} was replaced by its revision ${data.replacedBy}: pick that one.`;
  const closed = `${quoteNumber} is ${QUOTE_STATUS_MAP[status]?.label ?? status}: it stays as it is.`;
  const wayOut = closedQuoteWayOut(allowedTransitions);
  if (wayOut === "revise") return `${closed} Revise it on its page, then pick the revision here.`;
  return wayOut === "draft" ? `${closed} Set it back to Draft on its page to add to it.` : closed;
}

/**
 * The draft after the server answered with the stored quote: the keys only the server writes are
 * taken from it and, for a quote whose prices are closed (PRICING_CLOSED_STATUSES), so are the
 * prices - the server keeps those as stored on every save, and the page shows what is stored.
 * Everything else stays as the user has it. The revision of a Won quote has its prices open: the
 * editor's stay, as on any open quote.
 */
export function followStored(draft: Partial<SalesQuoteData>, stored: SalesQuoteData, status: QuoteStatus): Partial<SalesQuoteData> {
  const next: Record<string, unknown> = stripProtected(draft);
  const data = stored as Record<string, unknown>;
  for (const key of PROTECTED_KEYS) {
    if (key in data) next[key] = data[key];
  }
  if (isClosedQuote(status, stored)) {
    for (const key of PRICING_KEYS) {
      if (key in data) next[key] = data[key];
      else delete next[key];
    }
  }
  return next;
}

// Newest first, the order quotes are listed in; the reference settles it for two quotes created
// in the same instant. For lists that come from the server in no order (useAllSalesQuotes).
export function newestFirst(a: SalesQuote, b: SalesQuote): number {
  return b.createdAt.localeCompare(a.createdAt) || b.quoteNumber.localeCompare(a.quoteNumber);
}

// Freight cargo metrics. Weight and volume are the package lines added up; when the lines give
// none - no lines, or lines without a weight or without dimensions - the one weight and volume
// typed (or imported from an inquiry) for the whole shipment count instead, each on its own. The
// printed quotation and the New Shipment wizard go by them, and a figure that reaches the
// customer has to show on the screens first. Volumetric weight uses the standard air divisor of
// 6000 (cm³ → kg); chargeable weight is max(gross, volumetric). Weight / measure is the freight
// ton of sea freight: 1 t or 1 cbm, whichever is greater.
// A quote for full containers: its cargo is equipment (so many 40' HC), not packages.
export function isContainerQuote(data: Pick<SalesQuoteData, "serviceType">): boolean {
  return data.serviceType === "Sea FCL";
}

// A quote by sea: Sea FCL, Sea LCL or Sea Break Bulk.
export function isSeaQuote(data: Pick<SalesQuoteData, "serviceType">): boolean {
  return /^sea/i.test(data.serviceType ?? "");
}

// An air quote: charged by chargeable weight, never by W/M (the shipment's rule, @/lib/chargeBasis).
export function isAirQuote(data: Pick<SalesQuoteData, "serviceType">): boolean {
  return isAirFreight(data.serviceType);
}

// A sea quote's CY terms: at origin, then at destination, a container yard (CY) or the store door
// (SD). In the order Sales asked for.
export const CY_TERMS = ["CY/CY", "SD/CY", "SD/SD", "CY/SD"] as const;
export type CyTerms = (typeof CY_TERMS)[number];

/**
 * A quote's CY terms, or undefined until they are answered. A quote saved while CY was a yes / no
 * question reads "Yes" (through a container yard) as CY/CY and "No" as SD/SD.
 */
export function cyTermsOf(data: Pick<SalesQuoteData, "cy">): CyTerms | undefined {
  const cy = data.cy;
  if (cy === true) return "CY/CY";
  if (cy === false) return "SD/SD";
  return CY_TERMS.find((t) => t === cy);
}

/** Whether a quote's terms put a container yard at its origin, or at its destination. */
export const cyAtOrigin = (terms: CyTerms | undefined) => terms?.startsWith("CY") === true;
export const cyAtDestination = (terms: CyTerms | undefined) => terms?.endsWith("CY") === true;

/**
 * The places a quote's Routing needs before it is complete. An import on FOB starts at the port
 * of loading, so it needs no Origin; an export on CFR ends at the port of discharge, so it needs
 * no Destination.
 */
export function routingNeeds(data: Pick<SalesQuoteData, "direction" | "incoterm">): { origin: boolean; destination: boolean } {
  const incoterm = (data.incoterm ?? "").trim().toUpperCase();
  return {
    origin: !(data.direction === "Import" && incoterm === "FOB"),
    destination: !(data.direction === "Export" && incoterm === "CFR"),
  };
}

/** The Routing places a quote still needs, by their labels: "Place of Loading" (origin) and / or "Place of Delivery" (destination). */
export function routingMissing(data: Pick<SalesQuoteData, "direction" | "incoterm" | "origin" | "destination">): string[] {
  const needs = routingNeeds(data);
  return [needs.origin && !data.origin?.trim() && "Place of Loading", needs.destination && !data.destination?.trim() && "Place of Delivery"].filter(
    (x): x is string => !!x,
  );
}

// Whether a container type is a reefer: RF, or HR (the high-cube reefer), of any size.
export function isReeferType(type: string | undefined): boolean {
  // HR is the 40' high-cube reefer's former name, still on quotes saved before it was HRF.
  return /\b(RF|HRF|HR)$/.test((type ?? "").trim());
}

// Whether a quote carries a reefer container: its reefer requirements are then asked.
export function hasReefer(data: Pick<SalesQuoteData, "serviceType" | "containers">): boolean {
  return isContainerQuote(data) && (data.containers ?? []).some((c) => isReeferType(c.type));
}

// What a reefer quote still lacks: the set-point is required, and a tolerance asked for needs its
// value. Null when nothing is missing or the quote has no reefer.
export function reeferMissing(data: Pick<SalesQuoteData, "serviceType" | "containers" | "reefer">): string | null {
  if (!hasReefer(data)) return null;
  const r = data.reefer ?? {};
  if (typeof r.setPoint !== "number") return "Enter the reefer set-point temperature";
  if (r.toleranceRequired && typeof r.tolerance !== "number") return "Enter the set-point tolerance";
  return null;
}

// A quote's containers in one phrase, "2× 40' HC, 1× 20' DC" - the shipment's own summary of its
// boxes. Lines of one type are counted together; a line of no type or no quantity says nothing. An old
// "GP" box is named as the dictionary names it now, as its row is (SAL-0289), and counted with the "DC" ones.
export function fmtEquipment(lines: QuoteContainerLine[]): string {
  const counts = new Map<string, number>();
  for (const line of lines) {
    const type = containerType(line.type);
    const qty = Number(line.qty) || 0;
    if (type && qty > 0) counts.set(type, (counts.get(type) ?? 0) + qty);
  }
  return [...counts].map(([type, qty]) => `${qty}× ${type}`).join(", ");
}

export function computeCargo(data: SalesQuoteData) {
  const pkgs = data.packages ?? [];
  const boxes = data.containers ?? [];
  const n = (v: unknown) => Number(v) || 0;
  const totalPackages = pkgs.reduce((s, p) => s + n(p.qty), 0);
  // A full-container quote: its boxes, their TEU, and the cargo weight it declares per box. That
  // weight comes before the packages' (the packages ride in the boxes) and before a typed total.
  const totalContainers = boxes.reduce((s, c) => s + n(c.qty), 0);
  const teu = boxes.reduce((s, c) => s + n(c.qty) * teuForType(c.type), 0);
  const containersWeight = boxes.reduce((s, c) => s + n(c.qty) * n(c.weight), 0);
  const packagesWeight = pkgs.reduce((s, p) => s + n(p.qty) * n(p.weight), 0);
  const weightFromContainers = containersWeight > 0;
  const linesWeight = weightFromContainers ? containersWeight : packagesWeight;
  const linesCcm = pkgs.reduce((s, p) => s + n(p.qty) * n(p.length) * n(p.width) * n(p.height), 0);
  const weightFromLines = linesWeight > 0;
  const cbmFromLines = linesCcm > 0;
  const grossWeight = weightFromLines ? linesWeight : n(data.weight);
  const cbm = cbmFromLines ? linesCcm / 1_000_000 : n(data.cbm);
  const volumetricWeight = (cbm * 1_000_000) / AIR_DIVISOR;
  return {
    totalPackages,
    totalContainers,
    teu,
    /** The containers in one phrase, "2× 40' HC, 1× 20' DC" (an old GP box reads DC); empty without container lines. */
    equipment: fmtEquipment(boxes),
    grossWeight: Math.round(grossWeight * 100) / 100,
    cbm: Math.round(cbm * 1000) / 1000,
    /** Whether the weight / the volume are the lines' sum (containers' or packages'); otherwise they are the shipment's typed total. */
    weightFromLines,
    /** Whether the weight is the container lines' sum. */
    weightFromContainers,
    cbmFromLines,
    volumetricWeight: Math.round(volumetricWeight * 100) / 100,
    // The job's rule (@/lib/chargeBasis), from the weight and volume the job is made with (quoteToShipment).
    chargeableWeight: chargeableKg(Math.round(grossWeight * 100) / 100, Math.round(cbm * 1000) / 1000),
    weightMeasure: Math.round(Math.max(grossWeight / 1000, cbm) * 1000) / 1000,
    /** Cbm per ton of cargo (volume ÷ weight in tons); null until both are known. */
    weightRatio: grossWeight > 0 && cbm > 0 ? Math.round((cbm / (grossWeight / 1000)) * 100) / 100 : null,
  };
}

/** The unit of a line charged per W/M: its quantity is the cargo's weight / measure. */
export const WM_UNIT = "W/M";
/** The unit of a line charged per container: its quantity is the quote's number of containers. */
export const CONTAINER_UNIT = "container";
/**
 * The unit of a line charged per chargeable kg: its quantity is the quote's chargeable weight. Not
 * a bare "kg": a trucking tariff's lines are priced per kg too, as lump sums, and keep their unit.
 */
export const KG_UNIT = "chargeable kg";

/** Whether a line of this basis is priced per unit (W/M, container, chargeable kg) rather than as a lump sum. */
export const perUnitBasis = (basis: ChargeBasis | undefined): basis is "wm" | "container" | "kg" => basis === "wm" || basis === "container" || basis === "kg";

/** A line's basis in running text: " per W/M", " per container", " per chargeable kg"; nothing for a lump sum. */
export const perBasisText = (basis: ChargeBasis | undefined): string =>
  basis === "wm" ? " per W/M" : basis === "container" ? " per container" : basis === "kg" ? " per chargeable kg" : "";

/**
 * The containers a line charged per container is counted by: those of a full-container quote, of
 * one type when `type` is given ("40' HC"; an old "40' GP" is a 40' DC). A quote of another mode
 * has none, even with the container lines it kept from an earlier mode. `only`: a line priced for some
 * of the type's container lines counts the boxes of those (CostLine.containerLines).
 */
export function quoteContainerCount(data: SalesQuoteData, type?: string, only?: readonly string[]): number {
  if (!isContainerQuote(data)) return 0;
  if (!type) return computeCargo(data).totalContainers;
  const wanted = containerType(type);
  const counted = (c: QuoteContainerLine) => containerType(c.type) === wanted && (!only || (!!c.id && only.includes(c.id)));
  return (data.containers ?? []).reduce((sum, c) => sum + (counted(c) ? Number(c.qty) || 0 : 0), 0);
}

/**
 * The units a line of this basis is counted in on this quote: its weight / measure (on Sea LCL 1 at least), its chargeable
 * weight in kg (the figure Cargo details shows), or its containers - those of its container type,
 * when it has one, and of its own container lines, when it is priced for those only.
 */
export function basisUnits(data: SalesQuoteData, basis: ChargeBasis | undefined, type?: string, only?: readonly string[]): number {
  if (basis === "container") return quoteContainerCount(data, type, only);
  return basis === "kg" ? computeCargo(data).chargeableWeight : chargedWm(data);
}

/** The least W/M a Sea LCL shipment is charged for, as groupage is: 0.2 W/M pays for 1 (SA30-1959). */
export const MIN_LCL_WM = 1;

// The W/M a line per W/M is charged for: the cargo's, but on Sea LCL at least MIN_LCL_WM. None while it is not known.
function chargedWm(data: SalesQuoteData): number {
  const wm = computeCargo(data).weightMeasure;
  return data.serviceType === "Sea LCL" && wm > 0 ? Math.max(wm, MIN_LCL_WM) : wm;
}

/**
 * Whether a line per W/M is charged the minimum, not the cargo's own W/M: said beside it in Pricing and
 * on the customer's document. A line sent before the minimum was charged keeps its smaller quantity.
 */
export function chargesMinimumWm(line: CostLine, data: SalesQuoteData): boolean {
  return line.basis === "wm" && Number(line.qty) === MIN_LCL_WM && data.serviceType === "Sea LCL" && computeCargo(data).weightMeasure < MIN_LCL_WM;
}

/**
 * The units a total kept on a per-unit line (withBasis with no quantity yet, awaitsRate) is made a rate of: basisUnits,
 * but per chargeable kg none until the cargo is weighed. Before that the chargeable weight is only the volume weight of
 * what is measured so far - dimensions typed before the weight (S22-074: 600 kg, then 640 kg once weighed) - and a rate
 * made of it would stay when the chargeable weight moves.
 */
function rateUnits(data: SalesQuoteData, basis: ChargeBasis | undefined, type?: string, only?: readonly string[]): number {
  const cargo = computeCargo(data);
  if (basis === "kg" && !(cargo.grossWeight > 0)) return 0;
  // W/M is the greater of tonnes and cubic metres: with only one of them known it may still move the same way.
  if (basis === "wm" && !(cargo.grossWeight > 0 && cargo.cbm > 0)) return 0;
  return basisUnits(data, basis, type, only);
}

/** What a line's Amount column holds: per W/M, container or chargeable kg the rate per unit, otherwise the whole line. */
export function lineRate(line: CostLine): number {
  return Number(perUnitBasis(line.basis) ? (line.unitPrice ?? line.amount) : line.amount) || 0;
}

/**
 * The line with this in its Amount column. Per W/M or per container it is the rate: the line is
 * priced like a tariff line, the units (weight / measure, or containers) as its quantity and the
 * rate as its unit price, and its amount - what the totals, the margin and Costs Breakdown
 * count - is their product.
 */
export function withRate(line: CostLine, rate: number, units: number): CostLine {
  if (!perUnitBasis(line.basis)) return { ...line, amount: rate };
  // A line of one container type is counted in those containers, and says so ("40' HC").
  const unit = line.basis === "container" ? line.containerType || CONTAINER_UNIT : line.basis === "kg" ? KG_UNIT : WM_UNIT;
  return { ...line, value: units, qty: units, unit, unitPrice: rate, amount: roundCents(rate * units) };
}

// A line back from W/M, per chargeable kg or per container to a lump sum: it keeps its total (rate ×
// quantity becomes the lump sum), and nothing is priced per unit. Not its rate: a line of 640 kg at
// 2.10 would fall from 1,344.00 to 2.10 without a word (User Council, chair's finding, 20 Nov 2026).
// Nor its quantity: the units it was counted in (640 kg) would stand beside the kept total and read
// as 640 × 1,344.00, while a lump sum goes to the job as one (mock council S2-2).
function asLumpsum(line: CostLine): CostLine {
  const lumpsum: CostLine = { ...line, amount: Number(line.amount) || 0 };
  delete lumpsum.value;
  delete lumpsum.qty;
  delete lumpsum.unit;
  delete lumpsum.unitPrice;
  return lumpsum;
}

/**
 * The line given another basis, at the same total. To a per-unit basis its rate is the total ÷ the
 * new quantity, to the cent (Costs Breakdown takes a rate to 2 decimals, and copies a line per unit
 * only while quantity × rate gives its amount), so the total can move by that rounding; with no
 * quantity yet (no chargeable weight, W/M or containers in Cargo details) it keeps its total and has
 * no rate (0, never the lump sum) until Cargo details has the figure: withLineBasis then makes the
 * rate of the total (awaitsRate) - a typed total is not wiped by a basis picked first (system-21
 * review). To a lump sum, the rate × quantity becomes it. A lump sum of 1,344.00 set to per
 * chargeable kg at 640 kg is 2.10 per kg, not 1,344.00 per kg (User Council, chair's finding,
 * 20 Nov 2026). basisChangeNote says on the line what was done.
 */
export function withBasis(line: CostLine, basis: ChargeBasis, data: SalesQuoteData): CostLine {
  if ((line.basis ?? "lumpsum") === basis) return line;
  if (!perUnitBasis(basis)) return asLumpsum({ ...line, basis });
  const units = rateUnits(data, basis, line.containerType, line.containerLines);
  const total = Number(line.amount) || 0;
  if (units > 0) return withRate({ ...line, basis }, roundCents(total / units), units);
  return { ...withRate({ ...line, basis }, 0, 0), amount: total };
}

/**
 * A per-unit line given its basis while Cargo details had no figure for it (withBasis): no rate, no
 * quantity, and the total it had. A rate typed or priced on a line makes its amount rate × quantity,
 * so no other line looks so.
 */
export function awaitsRate(line: CostLine): boolean {
  return perUnitBasis(line.basis) && line.unitPrice === 0 && !(Number(line.qty) > 0) && (Number(line.amount) || 0) !== 0;
}

const twoDecimals = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// "640 kg", "3.840 W/M", "3 containers", "2 containers (40' HC)": a per-unit line's quantity as Cargo details counts it.
function unitsText(line: CostLine): string {
  const qty = Number(line.qty) || 0;
  if (line.basis === "wm") return `${qty.toLocaleString("en-US", { minimumFractionDigits: 3, maximumFractionDigits: 3 })} W/M`;
  if (line.basis === "kg") return `${qty.toLocaleString("en-US", { maximumFractionDigits: 2 })} kg`;
  const type = line.containerType ? ` (${line.containerType})` : "";
  return `${qty.toLocaleString("en-US")} container${qty === 1 ? "" : "s"}${type}`;
}

// Per chargeable kg a kept total waits for the cargo's weight (rateUnits).
const basisWords = (basis: ChargeBasis | undefined) => (basis === "kg" ? "weight" : basis === "wm" ? "weight and volume" : "containers");

/**
 * What a change of basis did to a line, said on the line (`before` the line as it was, `after` as
 * withBasis made it): "Rate set from the lump sum: 1,344.00 ÷ 640 kg = 2.10". Null when the basis
 * did not change, the line had no amount, or `after` was not made from `before` by withBasis (a
 * tariff picked again, a rate typed meanwhile).
 */
export function basisChangeNote(before: CostLine, after: CostLine): string | null {
  const from = before.basis ?? "lumpsum";
  const to = after.basis ?? "lumpsum";
  const total = Number(before.amount) || 0;
  if (from === to || !total) return null;
  if (!perUnitBasis(to)) {
    if (Number(after.amount) !== total || !perUnitBasis(from)) return null;
    return `Lump sum set from the rate: ${twoDecimals(lineRate(before))} × ${unitsText(before)} = ${twoDecimals(total)}`;
  }
  const units = Number(after.qty) || 0;
  const rate = Number(after.unitPrice) || 0;
  const was = from === "lumpsum" ? "the lump sum" : "the line's total";
  if (!(units > 0)) {
    if (rate !== 0 || Number(after.amount) !== total) return null;
    return `Cargo details has no ${basisWords(to)} yet, so the line keeps ${was} of ${twoDecimals(total)} and its rate is made from it once it has; or type the rate${perBasisText(to)}`;
  }
  if (rate !== roundCents(total / units)) return null;
  const moved = roundCents(rate * units) !== roundCents(total) ? `; the line now comes to ${twoDecimals(Number(after.amount) || 0)}` : "";
  return `Rate set from ${was}: ${twoDecimals(total)} ÷ ${unitsText(after)} = ${twoDecimals(rate)}${moved}`;
}

/**
 * Whether the quote offers a line this basis: per container only with containers, per chargeable kg
 * only on an air quote, W/M on any but an air one - air is charged by its chargeable weight (User
 * Council S1, owner answer Q10, 20 Nov 2026). Lump sum always.
 */
export function basisOffered(data: SalesQuoteData, basis: ChargeBasis | undefined): boolean {
  if (basis === "kg") return isAirQuote(data);
  if (basis === "wm") return !isAirQuote(data);
  if (basis === "container") return quoteContainerCount(data) > 0;
  return true;
}

/**
 * The lines charged by a basis the quote no longer offers (basisOffered) - its mode changed after
 * they were set, as per chargeable kg on a quote now Sea LCL - each with what it is charged by now:
 * Pricing warns of them, and changes none (User Council S1). A selling line that has its buying
 * line's basis is told of with that buying line. Empty when every line fits.
 */
export function basisMismatches(data: SalesQuoteData): string[] {
  const mode = data.serviceType?.trim() || "no freight mode";
  const said = (line: CostLine, side: string): string => {
    const name = line.description?.trim() || line.type?.trim() || "a line";
    const why =
      line.basis === "kg"
        ? `which only an Air quote offers; this ${mode} quote charges it by ${unitsText({ ...line, qty: basisUnits(data, "kg") })} now`
        : line.basis === "wm"
          ? `which an Air quote does not offer (it charges by chargeable weight); it is charged by ${unitsText({ ...line, qty: basisUnits(data, "wm") })} now`
          : "but the quote has no containers; it is charged by 0 containers now";
    return `${side} line "${name}" is charged${perBasisText(line.basis)}, ${why}`;
  };
  const buying = (data.buyingLines ?? []).filter((l) => perUnitBasis(l.basis) && !basisOffered(data, l.basis)).map((l) => said(l, "Buying"));
  const selling = (data.sellingLines ?? []).filter((l) => perUnitBasis(l.basis) && !basisOffered(data, l.basis) && buyingBasis(l, data.buyingLines ?? []) === undefined).map((l) => said(l, "Selling"));
  return [...buying, ...selling];
}

/**
 * What a copy that puts container prices on a quote of another freight mode is told as it is made
 * (owner's answer, 22 Dec 2026): they are per container, so on a Sea LCL quote they come to 0 until
 * they are priced again; their rates stay on the lines. Null when `data`, the quote as copied, has no such price.
 */
export function containerPricesNotice(data: SalesQuoteData): string | null {
  if (isContainerQuote(data)) return null;
  const perBox = (lines: CostLine[] | undefined) => (lines ?? []).filter((l) => l.basis === "container" && lineRate(l) !== 0).length;
  const count = Math.max(perBox(data.buyingLines), perBox(data.sellingLines));
  if (!count) return null;
  const mode = serviceTypeLabel(data.serviceType?.trim() ?? "");
  const [lines, they, their] = count === 1 ? ["1 charge is", "it comes", "Its rate stays on the line"] : [`${count} charges are`, "they come", "Their rates stay on the lines"];
  return `${lines} priced per container, and ${mode ? `${/^[aeiou]/i.test(mode) ? "an" : "a"} ${mode} quote` : "a quote without a freight mode"} has none: ${they} to 0 and must be priced again in Pricing. ${their}.`;
}

/**
 * The quote's lines as their basis has them: a selling line is charged by its buying line's basis,
 * and as a lump sum has its buying line's quantity;
 * a line charged per W/M has the cargo's weight / measure as its quantity (on Sea LCL 1 at least), one charged per
 * chargeable kg the chargeable weight, one charged per container the quote's number of containers (quoteContainerCount), and costs its rate times that - taken as it is set
 * to the basis, and followed while the cargo changes; a line set back to a lump sum keeps its total,
 * and so does one set to its basis before Cargo details had the figure, until it has (awaitsRate).
 * A selling line that takes another basis from its buying line keeps its total (withBasis). Null when
 * every line has them already.
 */
export function withLineBasis(data: SalesQuoteData): Pick<SalesQuoteData, "buyingLines" | "sellingLines"> | null {
  const termsCopied = withBuyingTerms(data.buyingLines, data.sellingLines);
  // A selling line given another basis by its buying line keeps its total, as the buying line does
  // in the editor (withBasis): a selling lump sum of 1,500.00 is not made 1,500.00 per kg.
  const sellingLines = termsCopied?.map((l, i) => {
    const was = data.sellingLines?.[i];
    const to = l.basis ?? "lumpsum";
    return was && perUnitBasis(to) && (was.basis ?? "lumpsum") !== to ? withBasis({ ...l, basis: was.basis }, to, data) : l;
  }) ?? data.sellingLines;
  const asBasis = (l: CostLine): CostLine => {
    if (perUnitBasis(l.basis)) {
      const units = basisUnits(data, l.basis, l.containerType, l.containerLines);
      // Given its basis before Cargo details had the figure: its total stays until it has, then
      // makes the rate, as a change of basis would have (withBasis) - per chargeable kg once the
      // cargo is weighed, not of the volume weight of dimensions typed first (rateUnits, S22-074).
      if (awaitsRate(l)) {
        const held = rateUnits(data, l.basis, l.containerType, l.containerLines);
        return held > 0 ? withRate(l, roundCents((Number(l.amount) || 0) / held), held) : l;
      }
      return withRate(l, lineRate(l), units);
    }
    const perUnit = l.unit === WM_UNIT || l.unit === KG_UNIT || l.unit === CONTAINER_UNIT || (!!l.containerType && l.unit === l.containerType);
    return perUnit ? asLumpsum(l) : l;
  };
  const same = (a: CostLine, b: CostLine) => a.value === b.value && a.qty === b.qty && a.unit === b.unit && a.unitPrice === b.unitPrice && a.amount === b.amount;
  let changed = !!termsCopied;
  const counted = (side: CostLine[] | undefined) =>
    side?.map((l) => {
      const next = asBasis(l);
      if (same(next, l)) return l;
      changed = true;
      return next;
    });
  const result = { buyingLines: counted(data.buyingLines), sellingLines: counted(sellingLines) };
  return changed ? result : null;
}

// The day the cargo is ready (YYYY-MM-DD), when the quote stores one; empty otherwise. The field
// can also hold what an inquiry said in words ("15 March", "ASAP" - an earlier import left such
// texts), which is no date to show, to sort a file by or to print: read as one it would come out
// as some day of another year. The quote page, the lists and the customer's document all go by
// this, so the document never states a readiness that no screen shows.
export function cargoReadyDay(data: SalesQuoteData): string {
  const ready = data.readyDate ?? "";
  return /^\d{4}-\d{2}-\d{2}$/.test(ready) ? ready : "";
}

// A package's dimensions as documents print them, "120×80×100". A dimension nobody entered is a
// dash; a package without any has nothing to print.
export function fmtDimensions(p: PackageLine): string {
  const dimensions = [p.length, p.width, p.height];
  return dimensions.some(Boolean) ? dimensions.map((d) => d || "—").join("×") : "";
}

// ── Money ──
// Every cost line keeps its own currency; the quote is presented in one (quoteCurrency) and its
// totals are the lines converted into it. Rates are CZK per 1 unit and conversions go through CZK,
// as in the shipment costs. `sheet` in the functions below is today's ČNB fixing and `live` today's
// fixing date and company ROE % (both from useCurrentExchangeRates). A quote that was sent carries
// its own ČNB snapshot (`fx`, stored by the server), which wins over both.

/** Today's pricing a draft is shown with: the ČNB fixing date and the company ROE %. */
export interface LivePricing {
  roePct: number;
  fixingDate: string;
}

/** Today's ČNB rates with their fixing date and ROE % - what a list prices its quotes with. */
export interface QuotePricing extends LivePricing {
  rates: ExchangeRates;
}

// A quote whose currency was never changed stores none and is in EUR.
export function quoteCurrency(data: SalesQuoteData): string {
  return data.currency || "EUR";
}

// CZK per 1 unit of `currency` for this quote. A sent quote uses its ČNB snapshot (`fx`); one sent
// before snapshots existed keeps the rates it stored (`rates`, the weekly sheet's back then). A
// draft is priced at today's ČNB fixing, its own `rates` only filling a currency ČNB does not
// publish. Null when none knows the currency: it is then left out, never converted at 1.
function rateOf(currency: string, data: SalesQuoteData, sheet: ExchangeRates): number | null {
  if (currency === "CZK") return 1;
  const own = data.rates?.[currency]?.rate;
  const draft = FX_DRAFT_STATUSES.has(data.quoteStatus ?? "draft");
  const rate = data.fx?.rates?.[currency] ?? (draft ? (sheet[currency] ?? own) : (own ?? sheet[currency]));
  return typeof rate === "number" && Number.isFinite(rate) && rate > 0 ? rate : null;
}

// The company ROE % a quote's selling lines in another currency carry: the one stored with a sent
// quote's rates, today's on a draft. 100 = pure ČNB.
function roeOf(data: SalesQuoteData, live?: LivePricing): number {
  return data.fx?.roePct ?? live?.roePct ?? 100;
}

/** What a selling line in `currency` carries on top of its conversion: the ROE % in another currency than the quote's, else nothing (1). */
export function sellingRoeFactor(currency: string, data: SalesQuoteData, live?: LivePricing): number {
  const to = quoteCurrency(data);
  return (currency || to) === to ? 1 : roeOf(data, live) / 100;
}

/**
 * A line's value: its amount; qty × unit price only when it has none (an older document, or a line
 * a tariff wrote without one) - the rule of the server's margin and gate (quotes lib/quoteMargin
 * lineAmount, C4), so the two read one number.
 */
export function lineValue(line: CostLine): number {
  const raw: unknown = line.amount;
  const typed = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
  if (Number.isFinite(typed)) return typed;
  return typeof line.qty === "number" && Number.isFinite(line.qty) && typeof line.unitPrice === "number" && Number.isFinite(line.unitPrice) ? line.qty * line.unitPrice : 0;
}

// One cost line in the quote's currency, rounded to cents on its own, so the lines a screen shows
// add up to exactly the total it shows. A selling line made in another currency also carries the
// ROE % (the FX buffer); a buying line never does. Null when a rate it needs is missing.
export function convertLine(
  line: CostLine,
  data: SalesQuoteData,
  sheet: ExchangeRates,
  opts: { selling?: boolean; live?: LivePricing } = {},
): number | null {
  const to = quoteCurrency(data);
  const from = line.currency || to;
  const amount = lineValue(line);
  if (from === to) return roundCents(amount);
  const fromRate = rateOf(from, data, sheet);
  const toRate = rateOf(to, data, sheet);
  if (fromRate === null || toRate === null) return null;
  const roe = opts.selling ? roeOf(data, opts.live) / 100 : 1;
  return roundCents(((amount * fromRate) / toRate) * roe);
}

/**
 * What 1 unit of `currency` is worth in the quote's currency at the quote's rates, without the ROE %
 * (the plain conversion buying lines get). Null when a rate it needs is missing.
 */
export function quoteCurrencyFactor(currency: string, data: SalesQuoteData, sheet: ExchangeRates): number | null {
  const to = quoteCurrency(data);
  const from = currency || to;
  if (from === to) return 1;
  const fromRate = rateOf(from, data, sheet);
  const toRate = rateOf(to, data, sheet);
  return fromRate === null || toRate === null ? null : fromRate / toRate;
}

function sumLines(lines: CostLine[] | undefined, data: SalesQuoteData, sheet: ExchangeRates, selling: boolean, live?: LivePricing) {
  const to = quoteCurrency(data);
  const missingRates = new Set<string>();
  let total = 0;
  for (const line of lines ?? []) {
    const converted = convertLine(line, data, sheet, { selling, live });
    if (converted !== null) {
      total += converted;
      continue;
    }
    // Left out of the total. The rate to enter is the one the conversion lacks: the line's, the
    // quote's, or both.
    for (const currency of [line.currency, to]) {
      if (rateOf(currency, data, sheet) === null) missingRates.add(currency);
    }
  }
  return { total: roundCents(total), missingRates: [...missingRates].sort() };
}

export interface QuoteTotals {
  /** The quote's currency; every amount below is in it. */
  currency: string;
  selling: number;
  buying: number;
  profit: number;
  /** Profit in percent of selling, to one decimal. Null when there is no selling to relate it to (or one below 0: a loss would read as a profit of 300 %). */
  margin: number | null;
  /** Currencies that could not be converted, sorted: no rate is known for them, and the lines that need one are not in the amounts above. */
  missingRates: string[];
  /** Those of them that keep a selling line out - the total a customer would be shown is then incomplete. */
  missingSellingRates: string[];
  /** Those of them that keep a buying line out. */
  missingBuyingRates: string[];
  /** ROE % applied to selling lines in another currency (100 = pure ČNB). */
  roePct: number;
  /** The ČNB fixing the rates come from; null while today's are loading. */
  fixingDate: string | null;
  /** The rates are the quote's own, stored by the server when it was sent. */
  fxLocked: boolean;
  /** When they were stored. */
  lockedAt: string | null;
  /** What stored them: the sending, or the winning of a quote that never went out. */
  storedWhen: "sent" | "won";
}

// What the margin's percent is taken of. A quote in another currency with every line in CZK: the lines' own CZK sums, as
// the server takes it (quotes lib/quoteMargin) - the cents there and back made 465 of 1,725 CZK 26.9 % (TRC-1867).
function marginShare(data: SalesQuoteData, selling: number, profit: number, live?: LivePricing): { gain: number; sold: number } {
  const [sells, buys] = [data.sellingLines ?? [], data.buyingLines ?? []];
  if (quoteCurrency(data) === "CZK" || !selling || ![...sells, ...buys].every((l) => l.currency === "CZK")) return { gain: profit, sold: selling };
  const roe = roeOf(data, live) / 100;
  const sold = roundCents(sells.reduce((n, l) => n + roundCents(lineValue(l) * roe), 0));
  return { gain: roundCents(sold - roundCents(buys.reduce((n, l) => n + roundCents(lineValue(l)), 0))), sold };
}

/**
 * What a quote's stored rates were stored by: its sending, or its becoming Won with no sending before it -
 * a shipment created from a Draft (SHP-0304).
 */
export const ratesStoredWhen = (data: Pick<SalesQuoteData, "sentAt" | "decidedAt">): "sent" | "won" => (!data.sentAt && data.decidedAt ? "won" : "sent");

export function computeTotals(data: SalesQuoteData, sheet: ExchangeRates, live?: LivePricing): QuoteTotals {
  const selling = sumLines(data.sellingLines, data, sheet, true, live);
  const buying = sumLines(data.buyingLines, data, sheet, false, live);
  const profit = roundCents(selling.total - buying.total);
  const share = marginShare(data, selling.total, profit, live);
  return {
    currency: quoteCurrency(data),
    selling: selling.total,
    buying: buying.total,
    profit,
    margin: share.sold > 0 ? Math.round((share.gain / share.sold) * 1000) / 10 : null,
    missingRates: [...new Set([...selling.missingRates, ...buying.missingRates])].sort(),
    missingSellingRates: selling.missingRates,
    missingBuyingRates: buying.missingRates,
    roePct: roeOf(data, live),
    fixingDate: data.fx?.fixingDate ?? (live?.fixingDate || null),
    fxLocked: !!data.fx,
    lockedAt: data.fx?.lockedAt ?? null,
    storedWhen: ratesStoredWhen(data),
  };
}

// The profit a quote calculated, in `currency`: converted from the quote's currency at the quote's
// own rates (those stored when it was sent), so it stays the figure the quote was sold at. Null
// when a rate it needs is missing.
export function quoteProfitIn(data: SalesQuoteData, sheet: ExchangeRates, currency: string): number | null {
  const { profit, currency: from } = computeTotals(data, sheet);
  if (from === currency) return profit;
  const fromRate = rateOf(from, data, sheet);
  const toRate = rateOf(currency, data, sheet);
  return fromRate === null || toRate === null ? null : roundCents((profit * fromRate) / toRate);
}

// One line saying which rates a quote's totals use - for the people pricing it.
// The note under the totals names the company ROE (Exchange) as the adjustment of the ČNB rates:
// 102 % reads "2% adjustment", 98 % "-2% adjustment"; at 100 % the rates are ČNB's as they are.
export function fxNote(totals: QuoteTotals): string {
  const currency = totals.currency;
  if (!totals.fixingDate) return `Totals in ${currency}. Loading today's ČNB rates…`;
  const day = formatDate(totals.fixingDate);
  const adjustment = Math.round((totals.roePct - 100) * 1000) / 1000;
  if (totals.fxLocked) {
    const rates = adjustment ? `based on ${adjustment}% adjustment of the ČNB rates of ${day}` : `at the ČNB rates of ${day}`;
    return `Totals in ${currency} ${rates} — stored when the quote was ${totals.storedWhen} ${formatDate(totals.lockedAt ?? "")}.`;
  }
  const rates = adjustment ? `based on ${adjustment}% adjustment of ČNB rates (${day})` : `at today's ČNB rates (${day})`;
  return `Totals in ${currency} ${rates} — stored on the quote when it is sent.`;
}

// The clause for the customer's document when charges in another currency were converted.
export function fxClause(data: SalesQuoteData, totals: QuoteTotals): string {
  const currency = quoteCurrency(data);
  const foreign = (data.sellingLines ?? []).some((l) => (l.currency || currency) !== currency);
  if (!foreign || !totals.fixingDate) return "";
  // The sign as the adjustment has it: an ROE of 98 % reads "(-2 %)", not "(+-2 %)" (SAL-1297).
  const adjustment = Math.round((totals.roePct - 100) * 1000) / 1000;
  const buffer = adjustment ? ` (${adjustment > 0 ? "+" : ""}${adjustment} %)` : "";
  return `Charges in other currencies converted to ${currency} at the ČNB rate of ${formatDate(totals.fixingDate)}${buffer}. Rates subject to ROE fluctuation; final amounts at the ČNB rate on the invoice date.`;
}

// The currencies whose rate the quote's totals depend on. A line in another currency than the
// quote's is converted through CZK, which takes the rate of both; CZK is the base and needs none.
export function ratesNeeded(data: SalesQuoteData): string[] {
  const to = quoteCurrency(data);
  const needed = new Set<string>();
  for (const line of [...(data.sellingLines ?? []), ...(data.buyingLines ?? [])]) {
    const from = line.currency || to;
    if (from !== to) needed.add(from).add(to);
  }
  needed.delete("CZK");
  return [...needed].sort();
}

// Why the customer's document must not be printed or sent, or null when it may be: a total that
// leaves selling lines out would offer the customer a wrong price. `sheetFailed`: the Exchange
// sheet could not be read, so the rates are not known to be missing and nobody is told to type one.
export function documentBlock(totals: QuoteTotals, sheetFailed: boolean): string | null {
  if (!totals.missingSellingRates.length) return null;
  if (sheetFailed) {
    return "Today's ČNB rates could not be loaded, so the total for the customer cannot be worked out. Try again in a moment.";
  }
  return `ČNB publishes no rate for ${totals.missingSellingRates.join(", ")}, so the total for the customer cannot be worked out. Price those lines in a currency ČNB publishes.`;
}

export type CurrencyAmount = [currency: string, amount: number];

// Amounts of several quotes are summed per currency and never across: "12,000 EUR · 3,000 USD",
// sorted by currency. Empty when there is nothing to add up.
export function fmtByCurrency(amounts: CurrencyAmount[]): string {
  const sums = new Map<string, number>();
  for (const [currency, amount] of amounts) sums.set(currency, (sums.get(currency) ?? 0) + amount);
  return [...sums]
    .filter(([, sum]) => roundCents(sum) !== 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, sum]) => fmtMoney(sum, currency))
    .join(" · ");
}

// The selling of several quotes added up per currency, and whether the sum is short: a quote with
// selling lines that have no exchange rate adds only what could be converted. Such a sum is marked
// wherever it is shown, as the quote's own figure is - a partial sum must not pass for the whole.
export function sellingSum(totals: QuoteTotals[]): { text: string; incomplete: boolean } {
  return {
    text: fmtByCurrency(totals.map((t) => [t.currency, t.selling])),
    incomplete: totals.some((t) => t.missingSellingRates.length > 0),
  };
}

export { businessDay, businessToday } from "@/lib/date";

// The last day of validity of a quote sent at `sentAt` as "valid N days": the sent day + N on the
// company's (Prague) calendar, as the server counts. Null when the sent date cannot be read.
export function validUntilAfter(sentAt: string | Date, days: number): string | null {
  const sent = new Date(sentAt);
  if (Number.isNaN(sent.getTime())) return null;
  const [y, m, d] = businessDay(sent).split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + days)).toISOString().slice(0, 10);
}

// The "Valid until" date the printed quotation shows: the date written on the quote. A quote sent
// before that date was written on sending carries "valid N days" instead and is valid until the
// sent day + N. Null for a quote that promises no validity. Whether a quote has expired is not
// worked out from it: the screens show the status the server gives.
export function quoteValidUntil(data: SalesQuoteData): string | null {
  return data.validUntil || (data.sentAt && data.validityDays ? validUntilAfter(data.sentAt, data.validityDays) : null);
}

const DAY_MS = 24 * 60 * 60 * 1000;

// How many days the quotation has been with the customer: since it was last sent. Null for a
// quote without a sent date and for one that is won or lost - a decided quote is not open any
// more, and a counter that keeps running on it reads as a problem.
export function daysOpen(quote: SalesQuote): number | null {
  if (!quote.sentAt || quote.status === "won" || quote.status === "lost") return null;
  return Math.floor((Date.now() - new Date(quote.sentAt).getTime()) / DAY_MS);
}

// Whether the customer should be contacted again is the server's answer: one rule for the flag
// and for the "needs follow-up" filter, judged at the moment the list was read.
export function needsFollowUp(quote: SalesQuote): boolean {
  return quote.followUpDue;
}

export interface CsvColumn {
  title: string;
  accessor: (q: SalesQuote) => string;
}

export function exportQuotesCsv(quotes: SalesQuote[], columns: CsvColumn[]): void {
  const headers = columns.map((c) => c.title);
  const rows = quotes.map((q) => columns.map((c) => c.accessor(q)));
  downloadCsv(`quotes-${businessToday()}.csv`, [headers, ...rows]);
}
