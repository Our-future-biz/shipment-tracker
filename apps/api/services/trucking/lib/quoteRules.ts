import type { PriceLine, RateExtras, ServiceLevelCode, TariffVersionInput } from "../interfaces/interfaces";
import { chargeable, chargeableKg, type Shipment } from "./rateEngine";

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

/**
 * Why a consignment may not name the quote at all, whatever prices it, or null: the quote is another customer's,
 * lost, replaced or not sent yet (a draft). The first part of `quoteRefusal`; a consignment priced from the tariff
 * or at an agreed price that names a quote is held to it too (TRC-2801: a draft quote was tied to a new job).
 */
export function quoteStateRefusal(q: Pick<QuoteFacts, "quoteNumber" | "customerId" | "status" | "effectiveStatus" | "data">, customerId: string): string | null {
  const name = `Quote ${q.quoteNumber}`;
  if (q.customerId !== customerId) return `${name} is for another customer`;
  if (q.status === "lost" || q.effectiveStatus === "lost") return `${name} is lost`;
  const data = isObject(q.data) ? q.data : {};
  // Replaced: sent, then revised - the revision (data.replacedBy, the server's key) is the quote now.
  if (q.status === "replaced") {
    const revision = typeof data.replacedBy === "string" && data.replacedBy ? ` ${data.replacedBy}` : "";
    return `${name} was replaced by its revision${revision}: price from that one`;
  }
  if (!PRICEABLE_QUOTE_STATUSES.includes(q.status)) return `${name} has not been sent to the customer: only a quoted or won quote can price a consignment`;
  return null;
}

/** Why a consignment may not be priced from the quote, or null. */
export function quoteRefusal(q: QuoteFacts, use: QuoteUse): string | null {
  const name = `Quote ${q.quoteNumber}`;
  const state = quoteStateRefusal(q, use.customerId);
  if (state) return state;
  const data = isObject(q.data) ? q.data : {};
  if (q.effectiveStatus === "expired" || (q.validUntil !== null && q.validUntil < use.today)) return `${name} is no longer valid (valid until ${q.validUntil ?? "—"})`;
  if (!isObject(data.roadPricing) || !isObject(data.roadPricing.sell)) return `${name} was not priced from the trucking tariffs`;
  if (q.roadMargin?.needsApproval) return `${name} has a margin below the floor that no manager approved`;
  return quoteLaneRefusal(q, use);
}

/**
 * Why the consignment's lane or scope is not the quote's, or null: the part of `quoteRefusal` that is about what
 * the quote was priced for, not about the quote's own state (sent, valid, approved). An edit of a consignment
 * already booked from the quote is held to this part only (Test Council S12-03): a quote that expired after the
 * booking still stands behind its price.
 */
export function quoteLaneRefusal(q: Pick<QuoteFacts, "quoteNumber" | "data">, use: Pick<QuoteUse, "fromPostcode" | "toPostcode" | "scope">): string | null {
  const name = `Quote ${q.quoteNumber}`;
  const data = isObject(q.data) ? q.data : {};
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
 * The Insurance surcharge as the rate engine wrote it on a quote: the engine labels the line "Insurance"
 * ("Insurance — minimum" at its minimum), and a quote line keeps that as its description, under the
 * road freight charge code (lib/roadLines). Only a line priced from a trucking tariff is looked at.
 */
const isInsuranceLine = (l: Record<string, unknown>): boolean => String(l.chargeCode ?? "").toUpperCase() === "INSURANCE" || /^insurance(\s|$)/i.test(String(l.description ?? "").trim());

/**
 * The price lines of the quote's trucking selling lines as they stand, in their one currency (a
 * line's own, else the quote's, EUR when it names none); an error when there are none or their
 * currencies differ (or are not CZK / EUR).
 */
export function quoteSellLines(q: Pick<QuoteFacts, "quoteNumber" | "data">): { ok: true; currency: "CZK" | "EUR"; total: number; lines: PriceLine[] } | { ok: false; reason: string } {
  const data = isObject(q.data) ? q.data : {};
  const quoteCurrency = typeof data.currency === "string" && data.currency ? data.currency : "EUR";
  // Without an Insurance line: a road quote priced before 27 Nov with a declared value still has one,
  // and D25 switched it off - sold with no policy behind it, it would make us the insurer (Test Council S10-13).
  const trucking = (Array.isArray(data.sellingLines) ? data.sellingLines : []).filter(
    (l): l is Record<string, unknown> => isObject(l) && typeof l.tariffRef === "string" && l.tariffRef.startsWith(TRUCKING_REF_PREFIX) && !isInsuranceLine(l),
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

/**
 * The extras a booking asks for, as a quote names them - counted the way the price counts them
 * (consignment.service rateRequestOf): the delivery notice is the delivery stop's only. A pick-up site's contact
 * to call adds no surcharge, so it is no extra the quote had to sell (Test Council S12-02).
 */
export function bookingExtras(b: QuoteBooking): Record<string, boolean> {
  return {
    adr: b.load.adr,
    tailLift: b.load.tailLift,
    avizace: b.delivery.avizaceRequired,
    timeWindow: !!(b.pickup.windowFrom || b.pickup.windowTo || b.delivery.windowFrom || b.delivery.windowTo),
    b2c: b.load.b2c,
    nonStackable: b.load.nonStackable,
  };
}

/** The four measures of a load a quote caps. */
type LoadMeasures = { palletPlaces: number; ldm: number; weightKg: number; cbm: number };

/**
 * Whether a bigger figure on a measure the quote left at 0 still costs the same on the quote's price list
 * (Test Council S12-10): the quantity the level's prices are read by, and what its per-kg and per-pallet
 * surcharges count, are no more than the quote's. A full truck priced per trip is the usual case: Sales left the
 * loading metres at 0 and the dispatcher types the real 13.6. False when the list or its level cannot be read.
 */
export function sameChargeAsQuoted(version: Pick<TariffVersionInput, "rates" | "bands" | "factors" | "rounding" | "surcharges"> | null, level: unknown, quoted: LoadMeasures, booked: LoadMeasures): boolean {
  if (!version || typeof level !== "string") return false;
  const bandIds = new Set(version.rates.filter((r) => r.serviceLevel === (level as ServiceLevelCode)).map((r) => r.bandId));
  const band = version.bands.find((x) => bandIds.has(x.id));
  if (!band) return false;
  const v = version as TariffVersionInput;
  const shipment = (l: LoadMeasures): Shipment => ({ fromPostcode: "", toPostcode: "", pickupDate: "", palletPlaces: l.palletPlaces, ldm: l.ldm, weightKg: l.weightKg, cbm: l.cbm, extras: {} as RateExtras });
  const [was, now] = [shipment(quoted), shipment(booked)];
  if (chargeable(band.basis, now, v).quantity > chargeable(band.basis, was, v).quantity + EPS) return false;
  if (version.surcharges.some((x) => x.calc === "PER_KG") && chargeableKg(now, v).kg > chargeableKg(was, v).kg + EPS) return false;
  if (version.surcharges.some((x) => x.calc === "PER_PALLET") && booked.palletPlaces > quoted.palletPlaces + EPS) return false;
  return true;
}

/** How a refusal ends: at a booking the price can still be chosen; on an edit the stored quote price must be given up. */
const TAILS = {
  booking: "price it from the tariff, or quote it again",
  // "Price again from the quote" runs the same check, so it cannot help (Test Council S12-03, the checker).
  edit: 'switch the sell price to "From the tariff" and tick "Price again", or give an agreed price',
} as const;

/**
 * Why the quote's price does not cover this booking (D21: the same level, a load up to the quote's, no extra the
 * quote did not sell), or null. Price it from the tariff then.
 *
 * `version` is the quote's sell price list version: with it, a measure the quote left at 0 is "not given" when the
 * bigger figure costs the same on that list (Test Council S12-10); without it a quoted 0 caps as any figure does.
 * `when` words the refusal for a new booking or for an edit of one already booked from the quote.
 */
export function quoteBookingRefusal(
  q: Pick<QuoteFacts, "quoteNumber" | "data">,
  b: QuoteBooking,
  version: Pick<TariffVersionInput, "rates" | "bands" | "factors" | "rounding" | "surcharges"> | null = null,
  when: keyof typeof TAILS = "booking",
): string | null {
  const data = isObject(q.data) ? q.data : {};
  const rp = isObject(data.roadPricing) ? data.roadPricing : {};
  const road = isObject(data.road) ? data.road : {};
  const name = `Quote ${q.quoteNumber}`;
  const tail = TAILS[when];
  if (b.serviceLevel && typeof rp.serviceLevel === "string" && b.serviceLevel !== rp.serviceLevel) {
    return `${name} is priced for ${String(rp.serviceLabel ?? rp.serviceLevel)}: ${when === "edit" ? "keep" : "book it at"} that level, or ${tail}`;
  }
  const num = (v: unknown) => (isNumber(v) ? v : 0);
  const quoted: LoadMeasures = { palletPlaces: num(road.palletPlaces), ldm: num(road.ldm), weightKg: num(road.weightKg), cbm: num(road.cbm) };
  let sameCharge: boolean | null = null;
  const over: string[] = [];
  const cap = (what: string, key: keyof LoadMeasures, unit: string) => {
    const [booked, was] = [b.load[key], road[key]];
    if (!isNumber(was) || booked <= was + EPS) return;
    // A measure the quote left at 0 was not given: no cap of its own, as long as the load costs the same (S12-10).
    if (was === 0) {
      sameCharge ??= sameChargeAsQuoted(version, rp.serviceLevel, quoted, b.load);
      if (sameCharge) return;
    }
    over.push(`${what} ${booked}${unit} (quoted ${was}${unit})`);
  };
  cap("pallet places", "palletPlaces", "");
  cap("loading metres", "ldm", " m");
  cap("weight", "weightKg", " kg");
  cap("volume", "cbm", " m³");
  if (over.length) return `The load is more than ${name} was priced for: ${over.join(", ")} - ${tail}`;
  const sold = isObject(road.extras) ? road.extras : {};
  const added = Object.entries(bookingExtras(b))
    .filter(([k, on]) => on && sold[k] !== true)
    // A delivery to a private person is always announced: the server ticks the notice with B2C
    // (consignmentRules cleanFields), the dispatcher did not. A quote that sold B2C is not refused for it
    // (Test Council S12-02 (b)); whether the two surcharges are both owed is the head of road's S12-Q2.
    .filter(([k]) => !(k === "avizace" && b.load.b2c && sold.b2c === true))
    .map(([k]) => EXTRA_WORDS[k] ?? k);
  if (added.length) return `${name} does not include ${added.join(", ")}: ${tail}`;
  return null;
}

/**
 * What of a consignment a quote's price was checked against, as one text: the lane, the level, the load's four
 * measures and the extras. An edit that leaves it as it was needs no new check (Test Council S12-03).
 */
export function quoteCoverKey(b: QuoteBooking, lane: { fromPostcode: string; toPostcode: string }): string {
  const { palletPlaces, ldm, weightKg, cbm } = b.load;
  return JSON.stringify([postcodeKey(lane.fromPostcode), postcodeKey(lane.toPostcode), b.serviceLevel, palletPlaces, ldm, weightKg, cbm, bookingExtras(b)]);
}

/** How far a booking's margin may fall under the quote's approved one and still be the same margin: the quote's currency round trip. */
const CARRY_ROUNDING_CZK = 0.5;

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
  // The quote's margin is worked out in the quote's currency and back to CZK, so a booking at the very same prices can
  // come out a few hellers lower (100 against 100.02 CZK, group recheck TC-0275): under half a crown is the same margin.
  if (bookingMarginCzk + CARRY_ROUNDING_CZK < a.marginCzk) return null;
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
