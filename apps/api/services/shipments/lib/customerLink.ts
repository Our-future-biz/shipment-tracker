// The customer's read-only link to a shipment (Council Outlay 8, D22): 32 random bytes in the URL,
// only their SHA-256 stored. What the page shows is an allow-list built here, field by field, so a
// new internal field can never reach a customer by accident. Pure, so it is unit-tested.

import { createHash, randomBytes } from "node:crypto";
import { addDays } from "../../../lib/businessDate";
import type { PublicShipmentStatus, TrackingMilestone } from "../interfaces/interfaces";
import { fmtNum } from "./cargoProjection";
import { CANCELLED_STATUS } from "./fieldDefaults";

/** Days after the delivery the link stays open. */
export const LINK_DAYS_AFTER_DELIVERY = 30;

/** The one answer to every link that doesn't open: nobody learns which ones existed. */
export const LINK_INVALID = "This link is no longer valid";

/** The answer to a link asked too often: the page shows it in the customer's language (web track/statusText). */
export const LINK_TOO_OFTEN = "This page was opened too many times in a short while. Please wait a minute and try again.";

/** How often one link may be asked in a rolling minute, its page and its PODs together: plenty for several people reloading it. */
export const LINK_ASKS_PER_MINUTE = 60;
/** How many links are counted at once: the one asked longest ago is forgotten first. */
const LINKS_COUNTED = 10_000;
const LINK_WINDOW_MS = 60_000;
const linkAsks = new Map<string, number[]>();

/**
 * Counts an ask of a link (its id, so only links that exist take up room); false when that would pass the limit. Kept
 * in this process only: with several instances each allows this many - a brake on a flood, not an exact quota.
 */
export function linkAskAllowed(linkId: string, now = Date.now()): boolean {
  const recent = (linkAsks.get(linkId) ?? []).filter((at) => now - at < LINK_WINDOW_MS);
  const allowed = recent.length < LINK_ASKS_PER_MINUTE;
  if (allowed) recent.push(now);
  // Put last, so the first ones are those not asked for the longest.
  linkAsks.delete(linkId);
  linkAsks.set(linkId, recent);
  for (const [id, asks] of linkAsks) {
    if (linkAsks.size <= LINKS_COUNTED && now - (asks.at(-1) ?? 0) < LINK_WINDOW_MS) break;
    linkAsks.delete(id);
  }
  return allowed;
}

export const hashLinkToken = (token: string): string => createHash("sha256").update(token, "utf8").digest("hex");

export function newLinkToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashLinkToken(token) };
}

export const looksLikeLinkToken = (token: unknown): token is string => typeof token === "string" && /^[A-Za-z0-9_-]{43}$/.test(token);

export const customerLinkUrl = (appUrl: string, token: string) => `${appUrl.replace(/\/+$/, "")}/track/${token}`;

/** The last day the link opens; null until the job is delivered. */
export const linkOpenUntil = (deliveryDay: string | null): string | null => (deliveryDay ? addDays(deliveryDay, LINK_DAYS_AFTER_DELIVERY) : null);

/** Whether a shipment can have an open link today. */
export function linkMayOpen(s: { status: string; actualDeliveryDate: string | null }, today: string): boolean {
  if (s.status === CANCELLED_STATUS) return false;
  const until = linkOpenUntil(s.actualDeliveryDate);
  return !until || today <= until;
}

interface StatusShipment {
  jobNumber: string;
  customerReference: string;
  tradeDirection: string;
  freightMode: string;
  pol: string;
  pod: string;
  vessel: string;
  voyage: string;
  origin: string;
  destination: string;
  /** As the job page shows them: the cargo lines' figures, else the typed ones. */
  pcs: string;
  typeOfPackages: string;
  /** "1,200" from the cargo lines; "" when they give none */
  totalGrossWeightKg: string;
  /** Typed on the job, in tons */
  totalWeightTons: string | null;
}

/** Whose page it is, and how the customer reaches us: the company's own details, never a person's. */
export interface OurContact {
  name: string;
  phone: string;
  email: string;
}

/** The weight a customer sees: the cargo lines' gross kg, else the tons typed on the job in kg; "" when neither. */
export function publicWeightKg(s: Pick<StatusShipment, "totalGrossWeightKg" | "totalWeightTons">): string {
  if (s.totalGrossWeightKg) return s.totalGrossWeightKg;
  const tons = Number(s.totalWeightTons);
  return s.totalWeightTons && Number.isFinite(tons) && tons > 0 ? fmtNum(Math.round(tons * 1000 * 100) / 100) : "";
}

type PublicState = PublicShipmentStatus["milestones"][number]["state"];

// A step whose planned day passed with no actual reads "not yet confirmed", never "late": the customer must
// not take a planned departure for one that happened, and "late" is ours to chase (User Council E2, Q15).
// Only the first open step is the next one: after an unconfirmed step the later ones are just planned.
// An earlier step nobody noted while a later one happened is only planned, as on the Tracking tab.
function publicStates(milestones: readonly TrackingMilestone[]): PublicState[] {
  const lastDone = milestones.reduce((last, m, i) => (m.state === "done" ? i : last), -1);
  let reached = false;
  return milestones.map((m, i): PublicState => {
    if (m.state === "done") return "done";
    if (i < lastDone) return "open";
    const state: PublicState = m.state === "late" ? "unconfirmed" : m.state === "next" && !reached ? "next" : "open";
    if (m.state === "late" || m.state === "next") reached = true;
    return state;
  });
}

/** What a customer sees of a shipment: nothing that isn't named here. */
export function publicStatusOf(
  shipment: StatusShipment,
  milestones: readonly TrackingMilestone[],
  containers: readonly string[],
  our: OurContact,
  now: Date,
  pickupReady = false,
  pods: readonly { id: string; fileName: string; deliveredAt: string | null }[] = [],
  inWarehouse = false,
): PublicShipmentStatus {
  const states = publicStates(milestones);
  return {
    ourCompany: our.name,
    reference: shipment.jobNumber,
    customerReference: shipment.customerReference,
    direction: shipment.tradeDirection,
    freightMode: shipment.freightMode,
    pol: shipment.pol,
    pod: shipment.pod,
    vessel: [shipment.vessel, shipment.voyage].filter(Boolean).join(" "),
    containers: [...containers],
    // User council E10: the whole route, what travels and whom to ask.
    origin: shipment.origin.trim(),
    destination: shipment.destination.trim(),
    pieces: shipment.pcs.trim(),
    packageType: shipment.typeOfPackages.trim(),
    weightKg: publicWeightKg(shipment),
    ourPhone: our.phone.trim(),
    ourEmail: our.email.trim(),
    milestones: milestones.map((m, i) => ({
      key: m.key,
      label: m.label,
      leg: m.leg,
      place: m.place,
      planned: m.planned,
      actual: m.actual,
      // A customs row's wording is the one detail meant for a customer.
      detail: m.key === "customs" ? m.detail : "",
      state: states[i]!,
    })),
    // The warehouse's word that the driver can come (Owl Council 2, S9): a yes, never the reasons it waits.
    pickupReady,
    // In our warehouse, with no call to collect it (Test Council S5-01, S5-02): never together with "ready".
    inWarehouse: inWarehouse && !pickupReady,
    // The PODs to download (Owl Council 3, S5): the file's id, name and delivery time only.
    pods: pods.map((p) => ({ id: p.id, fileName: p.fileName, deliveredAt: p.deliveredAt })),
    asOf: now.toISOString(),
  };
}
