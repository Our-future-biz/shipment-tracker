import type { interfaces } from "@/lib/api/client";
import type { TruckingSettings, TruckingSettingsUpdate } from "@/hooks/useTrucking";
import { isValidPsc } from "./hauliers";
import { followRecord, type HeldDraft } from "./saveConflict";

// Checks of the Trucking settings, the same limits the server holds them to.

export const MAX_LDM = 15.4;
export const VEHICLE_CODE_PATTERN = /^[a-z0-9_]+$/;
export const TEXT_PLACEHOLDERS = ["{orderRef}", "{haulier}", "{date}"] as const;

export interface SettingsDraft {
  serviceLevels: interfaces.ServiceLevelSetting[];
  vehicleTypes: interfaces.VehicleTypeSetting[];
  factors: interfaces.ChargeableFactors;
  marginFloor: interfaces.MarginFloor;
  transportOrder: interfaces.TransportOrderTexts;
  hub: interfaces.HubAddress;
  waitingFreeMinutes: WaitingFreeMinutes;
  /** The ADR safety adviser (Owl Council 3, C3) */
  adrSafetyAdviser: interfaces.AdrSafetyAdviser;
  /** Our carrier conditions' text (D27); a changed text is saved as the next version */
  carrierConditionsText: string;
}

export const NO_SAFETY_ADVISER: interfaces.AdrSafetyAdviser = { name: "", phone: "", email: "" };

/** Free waiting time per scope, as the screens use it (the API keeps it as waitingFreeTime). */
export interface WaitingFreeMinutes {
  LTL: number;
  FTL: number;
}

/** Free time before waiting time is charged, as the server defaults it. */
export const DEFAULT_WAITING_FREE: WaitingFreeMinutes = { LTL: 30, FTL: 120 };

/** The free waiting time of the settings; settings saved before Phase 6 have none yet. */
export const waitingFreeOf = (settings: Pick<interfaces.TruckingSettings, "waitingFreeTime"> | null | undefined): WaitingFreeMinutes => ({
  LTL: settings?.waitingFreeTime?.ltlMinutes ?? DEFAULT_WAITING_FREE.LTL,
  FTL: settings?.waitingFreeTime?.ftlMinutes ?? DEFAULT_WAITING_FREE.FTL,
});

/** The free waiting time as the API saves it. */
export const waitingFreeTimeOf = (m: WaitingFreeMinutes): interfaces.WaitingFreeTime => ({ ltlMinutes: m.LTL, ftlMinutes: m.FTL });

export const EMPTY_HUB: interfaces.HubAddress = { name: "", street: "", postcode: "", city: "", country: "CZ" };

/**
 * Whether our warehouse's address is set: LTL planning needs it. The server's rule (ltlRules.ts
 * hubIsSet): a name, a postcode and a city, the street optional - so the page never offers a board
 * the server refuses, or hides one it would give (User Council, Trucking: the two disagreed).
 */
export const hubIsSet = (hub: interfaces.HubAddress | null | undefined) => !!hub && !!hub.name.trim() && !!hub.postcode.trim() && !!hub.city.trim();

export const HUB_MISSING_TEXT = "Set the warehouse address in Trucking settings";

/** The longest warehouse street the server saves (ltlRules.ts cleanHub). */
export const HUB_STREET_MAX = 200;

/** The margin floor's hint: a margin below the percent or the amount is flagged (consignmentRules.ts marginOf). */
export const MARGIN_FLOOR_HINT = "A margin below either is flagged before it goes to the customer.";

/**
 * Why the hub address cannot be saved: left empty is fine (planning then waits), half-filled is not.
 * The street is optional, as on the server (ltlRules.ts cleanHub, hubIsSet).
 */
export function hubProblems(hub: interfaces.HubAddress): string[] {
  const filled = [hub.name, hub.street, hub.postcode, hub.city].some((v) => v.trim());
  if (!filled) return [];
  const out: string[] = [];
  if (!hub.name.trim()) out.push("Our warehouse: name");
  if (hub.street.trim().length > HUB_STREET_MAX) out.push(`Our warehouse: street is at most ${HUB_STREET_MAX} characters`);
  if (!isValidPsc(hub.postcode)) out.push("Our warehouse: postcode (PSČ) has 5 digits");
  if (!hub.city.trim()) out.push("Our warehouse: city");
  return out;
}

const isTime = (v: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const positive = (n: number) => Number.isFinite(n) && n > 0;

/** Why one vehicle type cannot be saved, or [] when it can. */
export function vehicleTypeProblems(v: interfaces.VehicleTypeSetting): string[] {
  const out: string[] = [];
  if (!VEHICLE_CODE_PATTERN.test(v.code)) out.push("code uses a–z, 0–9 and _ only");
  if (!v.label.trim()) out.push("label is required");
  if (!positive(v.capacityLdm) || v.capacityLdm > MAX_LDM) out.push(`LDM must be above 0 and at most ${MAX_LDM}`);
  if (!positive(v.capacityKg)) out.push("kg must be above 0");
  if (!Number.isInteger(v.palletPlaces) || v.palletPlaces < 0) out.push("pallet places must be a whole number, 0 or more");
  return out;
}

/** Why the settings cannot be saved, one line per problem. */
export function settingsProblems(d: SettingsDraft): string[] {
  const out: string[] = [];
  for (const s of d.serviceLevels) if (!isTime(s.cutoff)) out.push(`${s.label}: cut-off must be HH:MM`);
  const codes = new Set<string>();
  d.vehicleTypes.forEach((v, i) => {
    const name = v.label.trim() || `Vehicle type ${i + 1}`;
    for (const p of vehicleTypeProblems(v)) out.push(`${name}: ${p}`);
    if (codes.has(v.code)) out.push(`${name}: code ${v.code} is used twice`);
    codes.add(v.code);
  });
  if (!positive(d.factors.kgPerLdm) || !positive(d.factors.kgPerCbm) || !positive(d.factors.kgPerPalletPlace)) {
    out.push("Chargeable-weight factors must be above 0");
  }
  if (!(d.marginFloor.percent >= 0 && d.marginFloor.percent <= 100)) out.push("Margin floor % must be 0–100");
  if (!(d.marginFloor.minAmountCzk >= 0)) out.push("Minimum margin cannot be negative");
  if (!d.transportOrder.emailSubject.trim()) out.push("Transport-order e-mail subject is required");
  if (!d.transportOrder.emailBody.trim()) out.push("Transport-order e-mail body is required");
  out.push(...hubProblems(d.hub));
  const a = d.adrSafetyAdviser;
  const anyAdviser = !!(a.name.trim() || a.phone.trim() || a.email.trim());
  if (anyAdviser && (!a.name.trim() || !(a.phone.trim() || a.email.trim()))) out.push("ADR safety adviser: a name with a phone or an e-mail, or leave all three empty");
  for (const scope of ["LTL", "FTL"] as const) {
    const minutes = d.waitingFreeMinutes[scope];
    if (!Number.isInteger(minutes) || minutes < 0) out.push(`Free waiting time ${scope}: whole minutes, 0 or more`);
  }
  return out;
}

/** The working days of a service level in words; they follow from its code and are not edited. */
export function workingDaysText(code: interfaces.ServiceLevelCode, days: number): string {
  if (code === "EXP_FIXED") return "Date agreed per order";
  if (days === 0) return "Same day";
  return `${days} working day${days === 1 ? "" : "s"}`;
}

/** What the retention job's last run removed, in words (Owl Council 3, D29). */
export function retentionRunText(run: interfaces.RetentionRun | null, when: (iso: string) => string): string {
  if (!run) return "Not run yet.";
  const parts = [
    [run.consignments, "booking", "bookings"],
    [run.trips, "trip", "trips"],
    [run.events, "history entry", "history entries"],
    [run.sessions, "portal login", "portal logins"],
    [run.updates ?? 0, "old update to a job", "old updates to the jobs"],
  ]
    .filter(([n]) => (n as number) > 0)
    .map(([n, one, many]) => `${n} ${n === 1 ? one : many}`);
  return `Last run ${when(run.at)} by ${run.by}: ${parts.length ? `personal data removed from ${parts.join(", ")}` : "nothing was due"}.`;
}

// ---- the settings form's draft and its save (mock test TRC-2538) ---------------------------------

/** The form's draft of the settings as read. */
export const settingsDraftOf = (s: TruckingSettings): SettingsDraft => ({
  serviceLevels: structuredClone(s.serviceLevels),
  vehicleTypes: structuredClone(s.vehicleTypes),
  factors: { ...s.factors },
  marginFloor: { ...s.marginFloor },
  transportOrder: { ...s.transportOrder },
  // Settings saved before Phase 5 have no hub yet.
  hub: { ...EMPTY_HUB, ...s.hub },
  waitingFreeMinutes: waitingFreeOf(s),
  adrSafetyAdviser: { ...NO_SAFETY_ADVISER, ...s.adrSafetyAdviser },
  carrierConditionsText: s.carrierConditions?.text ?? "",
});

/** The settings as read, held as a draft with their version. */
export const heldSettingsOf = (s: TruckingSettings): HeldDraft<SettingsDraft> => ({ draft: settingsDraftOf(s), version: s.version });

/**
 * What the form holds once `next` is read after `seen`: the first read starts it; a newer one replaces the draft only
 * while nothing is edited here, and an edited draft keeps the version it was started from (followRecord).
 */
export function heldSettingsAfterRead(held: HeldDraft<SettingsDraft> | null, seen: TruckingSettings | null, next: TruckingSettings): HeldDraft<SettingsDraft> {
  return !held || !seen ? heldSettingsOf(next) : followRecord(held, heldSettingsOf(seen), heldSettingsOf(next));
}

/**
 * The save of the held draft, with the version the draft was started from, not the newest read: another manager's
 * save meanwhile then answers a conflict instead of being written over.
 */
export function settingsSaveRequest(held: HeldDraft<SettingsDraft>): TruckingSettingsUpdate {
  const { waitingFreeMinutes, ...rest } = held.draft;
  return { ...rest, waitingFreeTime: waitingFreeTimeOf(waitingFreeMinutes), version: held.version };
}

/** What Discard does: after a conflict it reads the newest settings, as Reload does (those held may be the old ones); else it starts again from the settings read. */
export const settingsDiscard = (conflict: boolean): "reload" | "restart" => (conflict ? "reload" : "restart");
