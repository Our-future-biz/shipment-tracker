import type { AgentBookingInput, AgentCharge } from "../interfaces/interfaces";
import { BOX_FREIGHT_MODE, linkReasonRefusal, stageHasLeft } from "./coLoadingSailing";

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

/** The packing groups; "none": the goods have none, as gases, and it was said. */
const PACKING_GROUPS = ["I", "II", "III", "none"];
const isPackingGroup = (v: string) => PACKING_GROUPS.includes(v);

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
  adrProperName: string;
  adrPackingGroup: string;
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
  if (input.adrProperName === undefined || input.adrPackingGroup === undefined) return { error: "This page is older than the app: reload it, then say whether the goods are dangerous." };
  const adrProperName = input.dangerous ? text(input.adrProperName) : "";
  const adrPackingGroup = input.dangerous ? input.adrPackingGroup.trim() : "";
  if (input.dangerous && !adrProperName) return { error: "Dangerous goods: give the proper shipping name (e.g. Paint)." };
  if (adrProperName.length > TEXT_MAX) return { error: `Dangerous goods: keep the proper shipping name to ${TEXT_MAX} characters.` };
  if (input.dangerous && !isPackingGroup(adrPackingGroup)) return { error: 'Dangerous goods: pick the packing group, or "None" where the goods have none.' };
  const money = checkCharges(kind, input.charges);
  if ("error" in money) return money;
  return { fields: { shipper, consignee, reference, cargoDescription, colli: input.colli, weightKg, volumeCbm, dangerous: input.dangerous, adrUn, adrClass, adrProperName, adrPackingGroup, charges: money.charges } };
}

/** W/M: the greater of its tonnes and its cbm. */
export const bookingFreightTons = (weightKg: number, volumeCbm: number): number => Math.round(Math.max(weightKg / 1000, volumeCbm) * 1000) / 1000;

interface Goods {
  dangerous: boolean;
  adrUn: string;
  adrClass: string;
  /** "" on a booking from before these two were asked. */
  adrProperName?: string;
  adrPackingGroup?: string;
}
/** "UN 1263 Paint · class 3 · PG II"; "" when not dangerous. */
export const bookingAdr = (b: Goods): string =>
  b.dangerous ? [[`UN ${b.adrUn}`, b.adrProperName].filter(Boolean).join(" "), `class ${b.adrClass}`, packingGroupOf(b) && `PG ${packingGroupOf(b)}`].filter(Boolean).join(" · ") : "";
/** The packing group as a cargo line keeps it; null where there is none. */
export const packingGroupOf = (b: Pick<Goods, "adrPackingGroup">): "I" | "II" | "III" | null => (b.adrPackingGroup === "I" || b.adrPackingGroup === "II" || b.adrPackingGroup === "III" ? b.adrPackingGroup : null);

/**
 * Why cargo is not booked on a sailing, nor a booking on it changed, or null: only while it is open and its departure day has
 * not passed. After the cut-off it is still booked, and the page says it is late (Council Outlay 18, D1 and D2).
 */
export function bookingClosed(sailing: { stage: string; departureDate: string | null }, today: string): string | null {
  if (sailing.stage !== "open") return "This sailing is closed for cargo: nothing can be booked on it or changed any more.";
  return sailing.departureDate !== null && sailing.departureDate < today ? "The departure date of this sailing has passed: nothing can be booked on it or changed until we give it a new date. Ask us." : null;
}

/** Why a waiting booking takes no space in the box, or null when it does. */
export function notCountedWhy(sailing: { id: string; stage: string }, b: { shipmentId: string | null; shipmentGone: boolean; onSailingId: string | null }): string | null {
  if (sailing.stage !== "open" && sailing.stage !== "closed") return "The sailing has left";
  if (!b.shipmentId) return null;
  if (b.shipmentGone) return "The shipment was cancelled";
  if (b.onSailingId === sailing.id) return "The shipment is in this box already";
  return b.onSailingId ? "The shipment is on another sailing" : null;
}

/** What accepting a booking of one of our shipments does with the dangerous goods the agent declared on it. */
export type DeclaredGoods = "none" | "write" | "mark" | "differs";

const unOf = (un: string | null | undefined) => (un ?? "").trim().replace(/^un\s*/i, "");

/**
 * - "none": the agent declared none, or the shipment names the same already.
 * - "write": the shipment names none; its one cargo line takes them, or a new line when it has no lines.
 * - "mark": it names none and has several lines, so which one it is, is not known: the shipment is marked dangerous only.
 * - "differs": it names others, which stay for a person to check.
 */
export function declaredGoods(b: { dangerous: boolean; adrUn: string; adrClass: string }, lines: readonly { adrUn?: string | null; adrClass?: string | null }[]): DeclaredGoods {
  if (!b.dangerous) return "none";
  const named = lines.map((l) => ({ un: unOf(l.adrUn), adrClass: (l.adrClass ?? "").trim() })).filter((l) => l.un || l.adrClass);
  if (named.some((l) => l.un === b.adrUn && (!l.adrClass || l.adrClass.toLowerCase() === b.adrClass.toLowerCase()))) return "none";
  if (named.length > 0) return "differs";
  return lines.length <= 1 ? "write" : "mark";
}

interface BookedCargo {
  shipper: string;
  colli: number;
  weightKg: number;
  volumeCbm: number;
}
/** What a booking is of, without its money: its kind, its shipment or shipper, its figures. */
export function cargoWords(kind: string, b: BookedCargo, jobNumber = ""): string {
  const n = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 3 });
  const label = isBookingKind(kind) ? BOOKING_KIND_LABEL[kind].toLowerCase() : kind;
  return `${label}, ${jobNumber || b.shipper || "no shipper"}, ${n(b.colli)} colli, ${n(b.weightKg)} kg, ${n(b.volumeCbm)} cbm`;
}
/** A booking in the sailing's history, which everybody reads: no money. */
export const bookingWords = (did: "made" | "changed" | "withdrawn" | "accepted" | "refused", kind: string, b: BookedCargo, jobNumber = ""): string => `Agent booking ${did}: ${cargoWords(kind, b, jobNumber)}`;

// ─── Our people's answer ───

/** Why this person does not accept the booking, or null: a routed one makes the agent our customer and brings its amounts, which a manager answers for (Council Outlay 18, D24). */
export const acceptRoleRefusal = (kind: string, manager: boolean): string | null =>
  kind === "routed" && !manager ? "Only a manager accepts routed cargo: it makes the agent the customer and brings the agent's amounts." : null;

export const DECISION_REASON_MAX = 300;

/** Why a refusal cannot be saved, or null: it always has its reason. */
export function refusalReasonProblem(reason: string): string | null {
  const text = reason.trim();
  if (!text) return "Say why the booking is refused: the agent sees it.";
  return text.length > DECISION_REASON_MAX ? `Keep the reason to ${DECISION_REASON_MAX} characters.` : null;
}

/** Why cargo cannot be accepted on a sailing at this stage with this reason, or null: as a shipment is linked, but never once it has left. */
export function acceptRefusal(stage: string, reason: string | undefined): string | null {
  if (stageHasLeft(stage)) return "This sailing has left: the booking can only be refused.";
  return linkReasonRefusal(stage, reason);
}

/** What the accepted booking's new shipment is made with. The rest starts as any new shipment's. */
export function shipmentOfBooking(
  b: BookingFields & { kind: string; agentCustomerId: string },
  service: { serviceName: string; mode: string; direction: string },
  sailing: { pol: string; pod: string; hub: string },
) {
  const routed = b.kind === "routed";
  const reference = b.reference.trim();
  return {
    tradeDirection: service.direction.trim().toLowerCase() === "export" ? "Export" : "Import",
    freightMode: BOX_FREIGHT_MODE[service.mode] ?? "",
    loadType: service.mode === "sea_lcl" ? "Consolidation" : "",
    department: "Operation Department",
    serviceName: service.serviceName,
    pol: sailing.pol,
    pod: sailing.pod,
    hub: sailing.hub,
    shipper: b.shipper,
    consignee: b.consignee,
    // The proper shipping name has no field of its own on a shipment: it stands with the goods, as on a bill of lading.
    cargoDescription: b.dangerous ? [b.cargoDescription, `Dangerous goods: ${bookingAdr(b)}`].filter(Boolean).join("\n") : b.cargoDescription,
    pcs: String(b.colli),
    totalWeightTons: String(Math.round(b.weightKg * 10) / 10_000),
    totalVolumeCbm: String(b.volumeCbm),
    dangerous: b.dangerous ? "Yes" : "No",
    // The UN number and class stand on a cargo line; its figures stay the totals above, as the agent gave no sizes.
    ...(b.dangerous
      ? { cargoDimensions: [{ pieces: String(b.colli), lengthCm: "", widthCm: "", heightCm: "", weightPerPcKg: "", volumePerPcM3: "", packageType: "", stackable: "", adrUn: b.adrUn, adrClass: b.adrClass, adrPackingGroup: packingGroupOf(b) }] }
      : {}),
    agentId: b.agentCustomerId,
    // Routed cargo is paid by the agent. Whose customer nominated cargo is, only our people know: left empty.
    ...(routed ? { customerId: b.agentCustomerId, customerReference: reference } : reference ? { personalReference: `Agent ref. ${reference}` } : {}),
  };
}
