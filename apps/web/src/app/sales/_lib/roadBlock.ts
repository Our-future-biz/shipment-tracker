import { escapeHtml } from "@/lib/html";
import { formatDate } from "@/lib/date";
import type { SalesQuoteData } from "./types";

// The road transport on the printed quote (Owl Council 3, S3 · D23): what the customer is sold - the lane, the
// load, the service level and the promised delivery, the extras - and the two rules it is billed by: the
// measured chargeable weight and the fuel index of the month of loading. The clauses say what the server does
// (apps/api/lib/roadLines FUEL_CLAUSE, MEASURED_CLAUSE).

export const FUEL_CLAUSE =
  "The fuel surcharge follows the fuel index of the month of loading: it is set again by that month's index when the order is booked.";
export const MEASURED_CLAUSE = "Billed on the chargeable weight of the goods as measured at loading, when it is above what was quoted.";

const EXTRAS: Record<string, string> = {
  adr: "Dangerous goods (ADR)",
  tailLift: "Tail lift",
  avizace: "Delivery notice",
  timeWindow: "Delivery in a time window",
  b2c: "Delivery to a private person",
  nonStackable: "Non-stackable goods",
};

const psc = (p: string) => {
  const digits = p.replace(/\s+/g, "");
  return /^\d{5}$/.test(digits) ? `${digits.slice(0, 3)} ${digits.slice(3)}` : p;
};
const num = (n: number, unit: string) => `${n.toLocaleString("en-GB", { maximumFractionDigits: 2 })}${unit}`;

/** The road block's HTML; "" for a quote not priced from the trucking tariffs. */
export function roadBlock(data: Pick<SalesQuoteData, "road" | "roadPricing">): string {
  const road = data.road;
  const rp = data.roadPricing;
  if (!road || !rp) return "";
  const esc = escapeHtml;
  const load = [
    road.pieces ? num(road.pieces, " pcs") : "",
    road.palletPlaces ? num(road.palletPlaces, " pallet places") : "",
    road.ldm ? num(road.ldm, " LDM") : "",
    road.weightKg ? num(road.weightKg, " kg") : "",
    road.cbm ? num(road.cbm, " m³") : "",
  ].filter(Boolean);
  const extras = Object.entries(EXTRAS)
    .filter(([k]) => (road.extras as unknown as Record<string, unknown>)[k] === true)
    .map(([, words]) => words);
  const promised = rp.promisedDate ? `${formatDate(rp.promisedDate)}${rp.promisedTime ? `, by ${rp.promisedTime}` : ""}` : rp.promiseNote || "—";
  return `<h2>Road transport</h2>
    <div class="route">${esc(psc(road.fromPostcode))}<span class="arrow">→</span>${esc(psc(road.toPostcode))}</div>
    <div class="grid">
      <div><span>Service</span>${esc(road.scope === "LTL" ? "Groupage" : road.scope === "FTL" ? "Full truck" : road.scope)} · ${esc(rp.serviceLabel)}</div>
      <div><span>Delivery by</span>${esc(promised)}</div>
      <div><span>Load</span>${esc(load.join(" · ") || "—")}</div>
      <div><span>Extras</span>${esc(extras.join(", ") || "None")}</div>
    </div>
    <div class="text">${esc(MEASURED_CLAUSE)} ${esc(FUEL_CLAUSE)}</div>`;
}
