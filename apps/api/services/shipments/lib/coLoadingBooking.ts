import type { AgentBookingInput, AgentCharge } from "../interfaces/interfaces";

// The rules of a handling agent's booking in the agent portal (owner's request, 29 Dec 2026). It comes from
// outside the company, so every field is checked here, whatever the page did. Pure.

export const BOOKING_KINDS = ["nominated", "routed"] as const;
export type BookingKind = (typeof BOOKING_KINDS)[number];
export const BOOKING_KIND_LABEL: Record<BookingKind, string> = { nominated: "Nominated", routed: "Routed" };
export const isBookingKind = (v: unknown): v is BookingKind => (BOOKING_KINDS as readonly unknown[]).includes(v);

const CURRENCIES = ["EUR", "USD", "CZK", "GBP", "CHF", "CNY", "JPY"];
const TEXT_MAX = 200;
const DESCRIPTION_MAX = 1000;
const COLLI_MAX = 100_000;
// What the columns hold and no cargo of one booking reaches.
const WEIGHT_MAX = 1_000_000;
const VOLUME_MAX = 10_000;
const AMOUNT_MAX = 99_999_999.99;
export const CHARGES_MAX = 10;
/** The most bookings one agent has waiting on one sailing. */
export const WAITING_MAX = 100;

/** A booking's fields made ready to keep. */
export interface BookingFields {
  shipper: string;
  consignee: string;
  reference: string;
  cargoDescription: string;
  colli: number;
  weightKg: number;
  volumeCbm: number;
  dangerous: boolean;
  adrUn: string;
  adrClass: string;
  charges: AgentCharge[];
}

const text = (v: string) => v.trim().replace(/\s+/g, " ");
const decimals = (n: number, places: number) => Math.abs(n * 10 ** places - Math.round(n * 10 ** places)) < 1e-6;

/** The money of a routed booking: at least one revenue or collectable, each with its amount, currency and what it is for. */
function checkCharges(kind: BookingKind, input: readonly AgentCharge[]): { charges: AgentCharge[] } | { error: string } {
  if (kind === "nominated") return input.length > 0 ? { error: "Revenue and collectables are given for routed shipments only." } : { charges: [] };
  if (input.length === 0) return { error: "A routed shipment needs its revenue, its collectables or both." };
  if (input.length > CHARGES_MAX) return { error: `Give at most ${CHARGES_MAX} amounts.` };
  const charges: AgentCharge[] = [];
  for (const c of input) {
    if (c.type !== "revenue" && c.type !== "collectable") return { error: "An amount is either revenue or a collectable." };
    const label = c.type === "revenue" ? "Revenue" : "Collectable";
    const what = text(c.what);
    if (!what) return { error: `${label}: say what the amount is for.` };
    if (what.length > TEXT_MAX) return { error: `${label}: keep what it is for to ${TEXT_MAX} characters.` };
    if (!Number.isFinite(c.amount) || c.amount <= 0) return { error: `${label} "${what}": give an amount above 0.` };
    if (c.amount > AMOUNT_MAX) return { error: `${label} "${what}": the amount is too large.` };
    if (!decimals(c.amount, 2)) return { error: `${label} "${what}": give the amount with at most two decimals.` };
    const currency = c.currency.trim().toUpperCase();
    if (!CURRENCIES.includes(currency)) return { error: `${label} "${what}": pick a currency.` };
    charges.push({ type: c.type, what, amount: Math.round(c.amount * 100) / 100, currency });
  }
  return { charges };
}

/** A booking as the agent sends it, checked: ready to keep, or why not. `named`: it is one of our shipments, whose own shipper and consignee count. */
export function checkBooking(kind: BookingKind, input: AgentBookingInput, named = false): { fields: BookingFields } | { error: string } {
  const [shipper, consignee, reference] = [text(input.shipper), text(input.consignee), text(input.reference)];
  const cargoDescription = input.cargoDescription.trim();
  if (!named && !shipper) return { error: "Give the shipper." };
  if (!named && !consignee) return { error: "Give the consignee." };
  if ([shipper, consignee, reference].some((t) => t.length > TEXT_MAX)) return { error: `Keep the shipper, the consignee and the reference to ${TEXT_MAX} characters each.` };
  if (cargoDescription.length > DESCRIPTION_MAX) return { error: `Keep the cargo description to ${DESCRIPTION_MAX} characters.` };
  if (!Number.isInteger(input.colli) || input.colli < 1 || input.colli > COLLI_MAX) return { error: "Give the number of colli, 1 or more." };
  // Rounded as it is kept, so nothing is stored as 0.
  const weightKg = Math.round(input.weightKg * 10) / 10;
  const volumeCbm = Math.round(input.volumeCbm * 1000) / 1000;
  if (!(weightKg > 0) || weightKg > WEIGHT_MAX) return { error: "Give the weight in kg, above 0." };
  if (!(volumeCbm > 0) || volumeCbm > VOLUME_MAX) return { error: "Give the volume in cbm, above 0." };
  const adrUn = input.dangerous ? input.adrUn.trim().replace(/^un\s*/i, "") : "";
  const adrClass = input.dangerous ? input.adrClass.trim() : "";
  if (input.dangerous && !/^\d{4}$/.test(adrUn)) return { error: "Dangerous goods: give the UN number, 4 digits (e.g. 1203)." };
  if (input.dangerous && !/^[1-9](\.[1-9][A-Z]?)?$/i.test(adrClass)) return { error: "Dangerous goods: give the class (e.g. 3 or 6.1)." };
  const money = checkCharges(kind, input.charges);
  if ("error" in money) return money;
  return { fields: { shipper, consignee, reference, cargoDescription, colli: input.colli, weightKg, volumeCbm, dangerous: input.dangerous, adrUn, adrClass, charges: money.charges } };
}

/** W/M: the greater of its tonnes and its cbm. */
export const bookingFreightTons = (weightKg: number, volumeCbm: number): number => Math.round(Math.max(weightKg / 1000, volumeCbm) * 1000) / 1000;

/** "UN 1263 · class 3"; "" when not dangerous. */
export const bookingAdr = (b: { dangerous: boolean; adrUn: string; adrClass: string }): string => (b.dangerous ? `UN ${b.adrUn} · class ${b.adrClass}` : "");

/** Why cargo is not booked on a sailing, nor a booking on it changed, or null: only while it is open. After the cut-off the page warns. */
export const bookingClosed = (stage: string): string | null => (stage === "open" ? null : "This sailing is closed for cargo: nothing can be booked on it or changed any more.");

/** Why a waiting booking takes no space in the box, or null when it does. */
export function notCountedWhy(sailing: { id: string; stage: string }, b: { shipmentId: string | null; shipmentGone: boolean; onSailingId: string | null }): string | null {
  if (sailing.stage !== "open" && sailing.stage !== "closed") return "The sailing has left";
  if (!b.shipmentId) return null;
  if (b.shipmentGone) return "The shipment was cancelled";
  if (b.onSailingId === sailing.id) return "The shipment is in this box already";
  return b.onSailingId ? "The shipment is on another sailing" : null;
}

/** A booking in the sailing's history, which everybody reads: no money. */
export function bookingWords(did: "made" | "changed" | "withdrawn", kind: string, b: { shipper: string; colli: number; weightKg: number; volumeCbm: number }, jobNumber = ""): string {
  const n = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 3 });
  const label = isBookingKind(kind) ? BOOKING_KIND_LABEL[kind].toLowerCase() : kind;
  return `Agent booking ${did}: ${label}, ${jobNumber || b.shipper || "no shipper"}, ${n(b.colli)} colli, ${n(b.weightKg)} kg, ${n(b.volumeCbm)} cbm`;
}
