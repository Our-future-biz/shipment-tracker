import type { interfaces } from "@/lib/api/client";

// Pure helpers of Plan trip (PlanTripModal): which blocked hauliers are named under the agreed-price
// picker, and the warnings of the haulier picked. Tested in planTrip.test.ts.

type Haulier = Pick<interfaces.HaulierListItem, "customerId" | "companyName" | "status" | "issues">;

/** How many blocked hauliers are named under the picker; the rest are counted, with a link to the Hauliers tab. */
export const BLOCKED_SHOWN = 8;

/**
 * The blocked hauliers the agreed-price picker leaves out (T3), by name, from the list already
 * read (it carries status and issues). Those the buy tariffs priced are left out here: they are
 * listed apart above ("Not offered — blocked") with their reasons already.
 */
export function blockedLeftOut<H extends Haulier>(hauliers: readonly H[], listedApart: readonly { customerId: string }[]): H[] {
  const apart = new Set(listedApart.map((x) => x.customerId));
  return hauliers.filter((h) => h.status === "blocked" && !apart.has(h.customerId)).sort((a, b) => a.companyName.localeCompare(b.companyName, "cs"));
}

/**
 * The hauliers the agreed-price picker offers: not blocked and, for dangerous goods, approved as
 * ADR-capable - Plan trip refuses any other on the server (mock-test run system-28).
 */
export function offeredForLoad<H extends Pick<interfaces.HaulierListItem, "status" | "adrCapable">>(hauliers: readonly H[], adr: boolean): H[] {
  return hauliers.filter((h) => h.status !== "blocked" && (!adr || h.adrCapable));
}

type VehicleType = Pick<interfaces.VehicleTypeSetting, "code" | "label">;

/** A vehicle type to pick, or a heading over some (antd Select's option groups). */
export interface VehicleOption {
  label: string;
  value?: string;
  options?: { value: string; label: string }[];
}

/**
 * The vehicle types offered for the haulier picked: its own first (the types on its Trucking
 * profile), the others after, under their own heading (user council T16: all five were offered to a
 * haulier with two). A haulier that lists none, or none picked yet, gets them all as one list.
 */
export function vehicleOptions(vehicles: readonly VehicleType[], haulierTypes: readonly string[] | undefined): VehicleOption[] {
  const option = (v: VehicleType) => ({ value: v.code, label: v.label });
  if (!haulierTypes?.length) return vehicles.map(option);
  const own = vehicles.filter((v) => haulierTypes.includes(v.code));
  const other = vehicles.filter((v) => !haulierTypes.includes(v.code));
  if (!own.length) return vehicles.map(option);
  return [
    { label: "This haulier's vehicles", options: own.map(option) },
    ...(other.length ? [{ label: "Other types", options: other.map(option) }] : []),
  ];
}

/** The warning when the vehicle type picked is not one the haulier lists; "" when it is, or nothing is known. */
export function vehicleWarning(vehicles: readonly VehicleType[], haulierTypes: readonly string[] | undefined, code: string | null): string {
  if (!code || !haulierTypes?.length || haulierTypes.includes(code)) return "";
  const label = vehicles.find((v) => v.code === code)?.label ?? code;
  return `${label} is not among the haulier's vehicles on its Trucking profile — check it can send one.`;
}

/**
 * The warnings of the haulier picked (an insurance expiring, no bank account from the VAT register
 * so its invoices will be blocked - T10, …): said before the trip is planned, never in its way.
 */
export function warningsOf(hauliers: readonly Haulier[], customerId: string | null | undefined): interfaces.HaulierIssue[] {
  if (!customerId) return [];
  return hauliers.find((h) => h.customerId === customerId)?.issues.filter((i) => i.severity === "warn") ?? [];
}

/** A haulier taken off the booking (ConsignmentDetail.takenOff): Plan trip marks it and does not pick it for the user. */
export interface TakenOff {
  haulierCustomerId: string;
  at: string;
  summary: string;
}

/** The hauliers taken off the booking by id, each with its latest time (the list comes newest first). */
export function takenOffBy(list: readonly TakenOff[]): Map<string, TakenOff> {
  const out = new Map<string, TakenOff>();
  for (const x of list) if (!out.has(x.haulierCustomerId)) out.set(x.haulierCustomerId, x);
  return out;
}

/**
 * The candidate Plan trip picks for the user: the engine's first that was not taken off this booking
 * (Test Council S8-12: after "Swap haulier" the first choice was the haulier just taken off); null
 * when every one was - the user then chooses on purpose.
 */
export const firstOffered = (candidateIds: readonly (string | null)[], takenOff: ReadonlyMap<string, unknown>): string | null =>
  candidateIds.find((id): id is string => !!id && !takenOff.has(id)) ?? null;

/** The choice "Another haulier at an agreed price" in Plan trip. */
export const AGREED = "__agreed__";

/**
 * Whether Plan trip asks the buy tariffs at all: they price CZ postcodes only (the server offers no
 * candidate for another country), and a 5-digit foreign postcode (DE 10115) would be priced as a Czech one.
 */
export const tariffsPriceLane = (c: { pickup: { country: string }; delivery: { country: string } }): boolean => c.pickup.country === "CZ" && c.delivery.country === "CZ";

/**
 * The choice Plan trip starts on: the user's own, else the haulier offered, else the agreed price once
 * the tariffs answered with none, could not be read (a foreign postcode that is not 5 digits) or were
 * not asked (a lane outside CZ); null only while they are still being read.
 */
export function planPicked(o: { choice: string | null; offered: string | null; candidates: number; result: boolean; error: boolean; asked: boolean }): string | null {
  if (o.choice !== null) return o.choice;
  if (o.candidates) return o.offered;
  return o.result || o.error || !o.asked ? AGREED : null;
}
