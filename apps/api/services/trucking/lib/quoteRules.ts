import type { PriceLine } from "../interfaces/interfaces";

// Pricing a consignment from a sales quote (decision 10, C9): which quote may be used, and the
// price it gives - built from the quote's trucking selling lines as they stand (edited or not),
// each line valued by its amount, in the one currency they share. Pure.

/** tariffRef of a quote line priced from a trucking tariff. */
const TRUCKING_REF_PREFIX = "trucking:";

/** Quote statuses a consignment may be priced from: sent to the customer (quoted, feedback) or won. */
export const PRICEABLE_QUOTE_STATUSES = ["quoted", "feedback", "won"];

/** What of a quote the rules read (quotes.salesQuoteGet). */
export interface QuoteFacts {
  quoteNumber: string;
  customerId: string | null;
  status: string;
  effectiveStatus: string;
  validUntil: string | null;
  /** The road margin as the quote works it out on read; null when the rule does not apply */
  roadMargin: { needsApproval: boolean } | null;
  data: unknown;
}

/** What the consignment asks of the quote. */
export interface QuoteUse {
  customerId: string;
  fromPostcode: string;
  toPostcode: string;
  scope: string;
  /** Prague day */
  today: string;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
/** "602 00" / "60200" → "60200" (spaces dropped, capitals). */
const postcodeKey = (p: unknown) => (typeof p === "string" ? p.replace(/\s+/g, "").toUpperCase() : "");

/** Why a consignment may not be priced from the quote, or null. */
export function quoteRefusal(q: QuoteFacts, use: QuoteUse): string | null {
  const name = `Quote ${q.quoteNumber}`;
  if (q.customerId !== use.customerId) return `${name} is for another customer`;
  if (q.status === "lost" || q.effectiveStatus === "lost") return `${name} is lost`;
  const data = isObject(q.data) ? q.data : {};
  // Replaced: sent, then revised - the revision (data.replacedBy, the server's key) is the quote now.
  if (q.status === "replaced") {
    const revision = typeof data.replacedBy === "string" && data.replacedBy ? ` ${data.replacedBy}` : "";
    return `${name} was replaced by its revision${revision}: price from that one`;
  }
  if (!PRICEABLE_QUOTE_STATUSES.includes(q.status)) return `${name} has not been sent to the customer: only a quoted or won quote can price a consignment`;
  if (q.effectiveStatus === "expired" || (q.validUntil !== null && q.validUntil < use.today)) return `${name} is no longer valid (valid until ${q.validUntil ?? "—"})`;
  if (!isObject(data.roadPricing) || !isObject(data.roadPricing.sell)) return `${name} was not priced from the trucking tariffs`;
  if (q.roadMargin?.needsApproval) return `${name} has a margin below the floor that no manager approved`;
  const road = isObject(data.road) ? data.road : null;
  if (!road) return `${name} names no lane: price it from the tariffs again`;
  if (postcodeKey(road.fromPostcode) !== postcodeKey(use.fromPostcode) || postcodeKey(road.toPostcode) !== postcodeKey(use.toPostcode)) {
    return `${name} is for ${String(road.fromPostcode)} → ${String(road.toPostcode)}: the consignment must have the same pick-up and delivery postcodes`;
  }
  if (road.scope !== use.scope) return `${name} is priced for ${String(road.scope)}, not ${use.scope}`;
  return null;
}

/**
 * A line's value: its amount (what the quote editor shows and a user may change by hand); qty ×
 * unit price only when it has no amount - the rule of the quote's margin gate (C4).
 */
export function quoteLineValue(line: Record<string, unknown>): number {
  const amount = isNumber(line.amount) ? line.amount : typeof line.amount === "string" && line.amount.trim() !== "" ? Number(line.amount) : NaN;
  if (Number.isFinite(amount)) return amount;
  if (isNumber(line.qty) && isNumber(line.unitPrice)) return line.qty * line.unitPrice;
  return 0;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * The price lines of the quote's trucking selling lines as they stand, in their one currency (a
 * line's own, else the quote's, EUR when it names none); an error when there are none or their
 * currencies differ (or are not CZK / EUR).
 */
export function quoteSellLines(q: Pick<QuoteFacts, "quoteNumber" | "data">): { ok: true; currency: "CZK" | "EUR"; total: number; lines: PriceLine[] } | { ok: false; reason: string } {
  const data = isObject(q.data) ? q.data : {};
  const quoteCurrency = typeof data.currency === "string" && data.currency ? data.currency : "EUR";
  const trucking = (Array.isArray(data.sellingLines) ? data.sellingLines : []).filter(
    (l): l is Record<string, unknown> => isObject(l) && typeof l.tariffRef === "string" && l.tariffRef.startsWith(TRUCKING_REF_PREFIX),
  );
  if (!trucking.length) return { ok: false, reason: `Quote ${q.quoteNumber} has no trucking selling lines` };
  const currencies = [...new Set(trucking.map((l) => (typeof l.currency === "string" && l.currency ? l.currency : quoteCurrency)))];
  if (currencies.length > 1) return { ok: false, reason: `Quote ${q.quoteNumber} sells road transport in ${currencies.join(" and ")}: one currency only` };
  const currency = currencies[0]!;
  if (currency !== "CZK" && currency !== "EUR") return { ok: false, reason: `Quote ${q.quoteNumber} sells road transport in ${currency}: only CZK or EUR` };
  const lines = trucking.map(
    (l): PriceLine => ({
      code: String(l.chargeCode ?? "road_freight"),
      label: String(l.description ?? ""),
      qty: isNumber(l.qty) ? l.qty : 1,
      unit: String(l.unit ?? ""),
      unitPrice: isNumber(l.unitPrice) ? l.unitPrice : quoteLineValue(l),
      amount: round2(quoteLineValue(l)),
    }),
  );
  return { ok: true, currency, total: round2(lines.reduce((a, l) => a + l.amount, 0)), lines };
}

// ---- the booking matches the quote (Owl Council 3, S1 · S10, D21) ----------------------------------

const EPS = 1e-6;

/** What of the booking the quote's price must cover. */
export interface QuoteBooking {
  serviceLevel: string | null;
  load: { palletPlaces: number; ldm: number; weightKg: number; cbm: number; adr: boolean; tailLift: boolean; b2c: boolean; nonStackable: boolean };
  pickup: { avizaceRequired: boolean; windowFrom: string | null; windowTo: string | null };
  delivery: { avizaceRequired: boolean; windowFrom: string | null; windowTo: string | null };
}

const EXTRA_WORDS: Record<string, string> = {
  adr: "dangerous goods (ADR)",
  tailLift: "a tail lift",
  avizace: "a delivery notice",
  timeWindow: "a time window",
  b2c: "a delivery to a private person",
  nonStackable: "non-stackable goods",
};

/** The extras a booking asks for, as a quote names them. */
export function bookingExtras(b: QuoteBooking): Record<string, boolean> {
  return {
    adr: b.load.adr,
    tailLift: b.load.tailLift,
    avizace: b.pickup.avizaceRequired || b.delivery.avizaceRequired,
    timeWindow: !!(b.pickup.windowFrom || b.pickup.windowTo || b.delivery.windowFrom || b.delivery.windowTo),
    b2c: b.load.b2c,
    nonStackable: b.load.nonStackable,
  };
}

/**
 * Why the quote's price does not cover this booking (D21: the same level, a load up to the quote's, no extra the
 * quote did not sell), or null. Price it from the tariff then.
 */
export function quoteBookingRefusal(q: Pick<QuoteFacts, "quoteNumber" | "data">, b: QuoteBooking): string | null {
  const data = isObject(q.data) ? q.data : {};
  const rp = isObject(data.roadPricing) ? data.roadPricing : {};
  const road = isObject(data.road) ? data.road : {};
  const name = `Quote ${q.quoteNumber}`;
  const tail = "price it from the tariff, or quote it again";
  if (b.serviceLevel && typeof rp.serviceLevel === "string" && b.serviceLevel !== rp.serviceLevel) {
    return `${name} is priced for ${String(rp.serviceLabel ?? rp.serviceLevel)}: book it at that level, or ${tail}`;
  }
  const over: string[] = [];
  const cap = (what: string, booked: number, quoted: unknown, unit: string) => {
    if (isNumber(quoted) && booked > quoted + EPS) over.push(`${what} ${booked}${unit} (quoted ${quoted}${unit})`);
  };
  cap("pallet places", b.load.palletPlaces, road.palletPlaces, "");
  cap("loading metres", b.load.ldm, road.ldm, " m");
  cap("weight", b.load.weightKg, road.weightKg, " kg");
  cap("volume", b.load.cbm, road.cbm, " m³");
  if (over.length) return `The load is more than ${name} was priced for: ${over.join(", ")} - ${tail}`;
  const sold = isObject(road.extras) ? road.extras : {};
  const added = Object.entries(bookingExtras(b))
    .filter(([k, on]) => on && sold[k] !== true)
    .map(([k]) => EXTRA_WORDS[k] ?? k);
  if (added.length) return `${name} does not include ${added.join(", ")}: ${tail}`;
  return null;
}

/**
 * The quote's manager approval of a margin below the floor, carried to the booking when its margin is the same or better (S10); else null.
 *
 * Never the booking's own people's approval (Test Council S8-03): `ownPeople` are who booked the
 * consignment and who planned its live trip - the two the Approve button refuses ("nobody approves
 * their own margin", D7). A manager who approved the quote's margin and then books it himself would
 * otherwise have approved his own booking; it waits for another manager instead. An approval that
 * does not say who gave it is not carried either, as nobody can tell it is not their own.
 */
export function carriedApproval(
  q: Pick<QuoteFacts, "quoteNumber" | "data">,
  bookingMarginCzk: number | null,
  ownPeople: readonly (string | null | undefined)[],
): { byUserId: string; byName: string; at: string; reason: string; marginCzk: number | null } | null {
  const data = isObject(q.data) ? q.data : {};
  const a = isObject(data.marginApproval) ? data.marginApproval : null;
  if (!a || bookingMarginCzk === null || !isNumber(a.marginCzk)) return null;
  if (bookingMarginCzk + 0.005 < a.marginCzk) return null;
  const approver = String(a.byUserId ?? "");
  if (!approver || ownPeople.includes(approver)) return null;
  return {
    byUserId: approver,
    byName: String(a.byName ?? ""),
    at: String(a.at ?? ""),
    reason: `Approved on quote ${q.quoteNumber}: ${String(a.reason ?? "")}`.slice(0, 500),
    marginCzk: bookingMarginCzk,
  };
}
