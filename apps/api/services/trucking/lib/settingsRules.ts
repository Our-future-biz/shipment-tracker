import { APIError } from "encore.dev/api";
import type {
  AdrSafetyAdviser,
  CarrierConditions,
  ChargeableFactors,
  MarginFloor,
  ServiceLevelCode,
  ServiceLevelSetting,
  TransportOrderTexts,
  TruckingSettingsInput,
  VehicleTypeSetting,
  WaitingFreeTime,
} from "../interfaces/interfaces";
import { cleanHub, EMPTY_HUB } from "./ltlRules";

// The trucking settings: defaults when a company has saved none, and the checks a save must pass.

/** All service levels, in the order they are always shown, with their fixed working days. */
export const SERVICE_LEVEL_CODES: readonly ServiceLevelCode[] = ["D1", "D2", "D3", "D4", "EXP_SAMEDAY", "EXP_1000", "EXP_1200", "EXP_FIXED"];

/**
 * The hour an Express level promises the delivery by (rateEngine promiseOf says "by 10:00"), kept on
 * the consignment, printed on the order and measured (Owl Council 3, R5 · S2); null for the others.
 */
export const PROMISED_HOUR: Partial<Record<ServiceLevelCode, string>> = { EXP_1000: "10:00", EXP_1200: "12:00" };
export const promisedHourOf = (level: ServiceLevelCode | null | undefined): string | null => (level ? (PROMISED_HOUR[level] ?? null) : null);

const WORKING_DAYS: Record<ServiceLevelCode, number> = {
  D1: 1,
  D2: 2,
  D3: 3,
  D4: 4,
  EXP_SAMEDAY: 0,
  EXP_1000: 1,
  EXP_1200: 1,
  EXP_FIXED: 0,
};

const level = (code: ServiceLevelCode, label: string, cutoff: string): ServiceLevelSetting => ({
  code,
  label,
  workingDays: WORKING_DAYS[code],
  cutoff,
  active: true,
});

// The D levels count working days (weekends and Czech holidays skipped), and say so: "+2 days" read
// as calendar days (user council T15).
export const DEFAULT_SERVICE_LEVELS: ServiceLevelSetting[] = [
  level("D1", "+1 working day", "12:00"),
  level("D2", "+2 working days", "12:00"),
  level("D3", "+3 working days", "12:00"),
  level("D4", "+4 working days", "12:00"),
  level("EXP_SAMEDAY", "Express same day", "10:00"),
  level("EXP_1000", "Express by 10:00", "15:00"),
  level("EXP_1200", "Express by 12:00", "15:00"),
  level("EXP_FIXED", "Express fixed date", "15:00"),
];

/** The labels the D levels had by default before; a saved row still holding one reads with today's default. */
const OLD_DEFAULT_LABELS: Partial<Record<ServiceLevelCode, string>> = { D1: "+1 day", D2: "+2 days", D3: "+3 days", D4: "+4 days" };

/** A saved level, its label brought up to the default when it is still the old default (a label set by hand stays). */
const withCurrentLabel = (saved: ServiceLevelSetting, d: ServiceLevelSetting): ServiceLevelSetting =>
  OLD_DEFAULT_LABELS[d.code] === saved.label ? { ...saved, label: d.label } : saved;

const vehicle = (code: string, label: string, capacityLdm: number, capacityKg: number, palletPlaces: number, tailLift: boolean): VehicleTypeSetting => ({
  code,
  label,
  capacityLdm,
  capacityKg,
  palletPlaces,
  tailLift,
  active: true,
});

export const DEFAULT_VEHICLE_TYPES: VehicleTypeSetting[] = [
  vehicle("van", "Van", 3.0, 1200, 6, false),
  vehicle("solo_72", "Solo truck 7.2 m", 7.2, 9000, 18, false),
  vehicle("solo_72_lift", "Solo truck 7.2 m with tail lift", 7.2, 9000, 18, true),
  vehicle("tautliner_136", "Tautliner 13.6 m", 13.6, 24000, 33, false),
  vehicle("mega_136", "Mega trailer 13.6 m", 13.6, 24000, 33, false),
];

export const DEFAULT_FACTORS: ChargeableFactors = { kgPerLdm: 1750, kgPerCbm: 250, kgPerPalletPlace: 400 };

export const DEFAULT_MARGIN_FLOOR: MarginFloor = { percent: 8, minAmountCzk: 300 };

export const DEFAULT_TRANSPORT_ORDER: TransportOrderTexts = {
  emailSubject: "Transport order {orderRef} – {date}",
  emailBody:
    "Dear {haulier},\n\nplease find attached our transport order {orderRef} for {date}.\n" +
    "Kindly confirm the order by return e-mail and let us know the vehicle registration and the driver's name.\n\n" +
    "Thank you and kind regards",
};

export const DEFAULT_WAITING_FREE_TIME: WaitingFreeTime = { ltlMinutes: 30, ftlMinutes: 120 };

export const NO_SAFETY_ADVISER: AdrSafetyAdviser = { name: "", phone: "", email: "" };

export const NO_CONDITIONS: CarrierConditions = { text: "", version: 0, savedAt: null, savedBy: "" };
export const MAX_CONDITIONS = 20000;

/**
 * The carrier conditions after a save that sends `text` (D27): the same text keeps its version; a
 * changed one is the next version, with who and when. Left out (undefined), the saved ones stay.
 */
export function nextConditions(stored: CarrierConditions, text: string | undefined, by: string, at: Date): CarrierConditions {
  if (text === undefined) return stored;
  const clean = String(text).replace(/\r\n/g, "\n").trim();
  if (clean.length > MAX_CONDITIONS) throw bad(`The carrier conditions can be at most ${MAX_CONDITIONS} characters long`);
  if (clean === stored.text) return stored;
  return { text: clean, version: stored.version + 1, savedAt: at.toISOString(), savedBy: by };
}

/** Named: a name and a way to reach them. */
export const safetyAdviserNamed = (a: AdrSafetyAdviser | null | undefined) => !!a?.name.trim() && !!(a.phone.trim() || a.email.trim());

/** The safety adviser as saved: all empty, or a name with a phone or an e-mail. */
export function cleanSafetyAdviser(a: AdrSafetyAdviser | null | undefined): AdrSafetyAdviser {
  const out = {
    name: text(a?.name ?? "", "The safety adviser's name", 100, false),
    phone: text(a?.phone ?? "", "The safety adviser's phone", 40, false),
    email: text(a?.email ?? "", "The safety adviser's e-mail", 200, false),
  };
  if (!out.name && !out.phone && !out.email) return NO_SAFETY_ADVISER;
  if (!out.name || (!out.phone && !out.email)) throw bad("Name the ADR safety adviser with a phone or an e-mail, or leave all three empty");
  if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)) throw bad("The safety adviser's e-mail is not an e-mail address");
  return out;
}

export const DEFAULT_SETTINGS: TruckingSettingsInput = {
  serviceLevels: DEFAULT_SERVICE_LEVELS,
  vehicleTypes: DEFAULT_VEHICLE_TYPES,
  factors: DEFAULT_FACTORS,
  marginFloor: DEFAULT_MARGIN_FLOOR,
  transportOrder: DEFAULT_TRANSPORT_ORDER,
  hub: EMPTY_HUB,
  waitingFreeTime: DEFAULT_WAITING_FREE_TIME,
  adrSafetyAdviser: NO_SAFETY_ADVISER,
  carrierConditions: NO_CONDITIONS,
};

/** Largest loading length a vehicle may have: mega trailers and road trains (13.6 m is a standard trailer). */
export const MAX_VEHICLE_LDM = 15.4;
const MAX_VEHICLE_TYPES = 50;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const VEHICLE_CODE = /^[a-z0-9_]{1,40}$/;

const bad = (message: string) => APIError.invalidArgument(message);
const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

const text = (v: unknown, what: string, max: number, required = true): string => {
  const s = typeof v === "string" ? v.trim() : "";
  if (required && !s) throw bad(`${what} is required`);
  if (s.length > max) throw bad(`${what} can be at most ${max} characters long`);
  return s;
};

/** All 8 service levels, each once, returned in the fixed order with their fixed working days. */
export function cleanServiceLevels(levels: ServiceLevelSetting[]): ServiceLevelSetting[] {
  if (!Array.isArray(levels)) throw bad("Service levels are missing");
  const byCode = new Map<string, ServiceLevelSetting>();
  for (const l of levels) {
    if (!SERVICE_LEVEL_CODES.includes(l?.code)) throw bad(`Unknown service level "${String(l?.code)}"`);
    if (byCode.has(l.code)) throw bad(`Service level ${l.code} is listed twice`);
    byCode.set(l.code, l);
  }
  const missing = SERVICE_LEVEL_CODES.filter((c) => !byCode.has(c));
  if (missing.length) throw bad(`All 8 service levels must be sent; missing: ${missing.join(", ")}`);
  return SERVICE_LEVEL_CODES.map((code) => {
    const l = byCode.get(code)!;
    const cutoff = typeof l.cutoff === "string" ? l.cutoff.trim() : "";
    if (!HHMM.test(cutoff)) throw bad(`Service level ${code}: the cut-off must be a time like 12:00`);
    return {
      code,
      label: text(l.label, `Service level ${code}: the label`, 60),
      workingDays: WORKING_DAYS[code],
      cutoff,
      active: l.active === true,
    };
  });
}

export function cleanVehicleTypes(types: VehicleTypeSetting[]): VehicleTypeSetting[] {
  if (!Array.isArray(types) || !types.length) throw bad("At least one vehicle type is needed");
  if (types.length > MAX_VEHICLE_TYPES) throw bad(`At most ${MAX_VEHICLE_TYPES} vehicle types are allowed`);
  const seen = new Set<string>();
  return types.map((t) => {
    const code = typeof t?.code === "string" ? t.code.trim() : "";
    if (!VEHICLE_CODE.test(code)) throw bad(`Vehicle type code "${code}" may only use a-z, 0-9 and _ (at most 40 characters)`);
    if (seen.has(code)) throw bad(`Vehicle type code "${code}" is used twice`);
    seen.add(code);
    const label = text(t.label, `Vehicle type ${code}: the name`, 80);
    if (!isNumber(t.capacityLdm) || t.capacityLdm <= 0 || t.capacityLdm > MAX_VEHICLE_LDM) {
      throw bad(`Vehicle type ${code}: loading metres must be more than 0 and at most ${MAX_VEHICLE_LDM}`);
    }
    if (!isNumber(t.capacityKg) || t.capacityKg <= 0) throw bad(`Vehicle type ${code}: the payload in kg must be more than 0`);
    if (!Number.isInteger(t.palletPlaces) || t.palletPlaces < 0) throw bad(`Vehicle type ${code}: pallet places must be a whole number, 0 or more`);
    return {
      code,
      label,
      capacityLdm: t.capacityLdm,
      capacityKg: t.capacityKg,
      palletPlaces: t.palletPlaces,
      tailLift: t.tailLift === true,
      active: t.active === true,
    };
  });
}

export function cleanFactors(f: ChargeableFactors): ChargeableFactors {
  const factor = (v: unknown, what: string): number => {
    if (!isNumber(v) || v <= 0) throw bad(`${what} must be more than 0`);
    return v;
  };
  return {
    kgPerLdm: factor(f?.kgPerLdm, "Kg per loading metre"),
    kgPerCbm: factor(f?.kgPerCbm, "Kg per cubic metre"),
    kgPerPalletPlace: factor(f?.kgPerPalletPlace, "Kg per pallet place"),
  };
}

export function cleanMarginFloor(m: MarginFloor): MarginFloor {
  if (!isNumber(m?.percent) || m.percent < 0 || m.percent > 100) throw bad("The margin floor percent must be between 0 and 100");
  if (!isNumber(m?.minAmountCzk) || m.minAmountCzk < 0) throw bad("The minimum margin in CZK cannot be negative");
  return { percent: m.percent, minAmountCzk: m.minAmountCzk };
}

export function cleanTransportOrder(t: TransportOrderTexts): TransportOrderTexts {
  return {
    emailSubject: text(t?.emailSubject, "The transport-order e-mail subject", 200),
    emailBody: text(t?.emailBody, "The transport-order e-mail text", 5000),
  };
}

/** Free waiting time per scope: whole minutes from 0 to a day. */
export function cleanWaitingFreeTime(w: WaitingFreeTime): WaitingFreeTime {
  const minutes = (v: unknown, what: string): number => {
    if (!Number.isInteger(v) || (v as number) < 0 || (v as number) > 1440) throw bad(`${what} must be whole minutes from 0 to 1440`);
    return v as number;
  };
  return { ltlMinutes: minutes(w?.ltlMinutes, "Free waiting time for LTL"), ftlMinutes: minutes(w?.ftlMinutes, "Free waiting time for FTL") };
}

/** The settings as they are saved; throws invalid_argument with a plain-English message. */
export function cleanSettings(input: TruckingSettingsInput): TruckingSettingsInput {
  return {
    serviceLevels: cleanServiceLevels(input.serviceLevels),
    vehicleTypes: cleanVehicleTypes(input.vehicleTypes),
    factors: cleanFactors(input.factors),
    marginFloor: cleanMarginFloor(input.marginFloor),
    transportOrder: cleanTransportOrder(input.transportOrder),
    hub: cleanHub(input.hub),
    waitingFreeTime: cleanWaitingFreeTime(input.waitingFreeTime),
    adrSafetyAdviser: cleanSafetyAdviser(input.adrSafetyAdviser),
    // Worked out by nextConditions (the version follows the text); kept as given here.
    carrierConditions: input.carrierConditions ?? NO_CONDITIONS,
  };
}

/**
 * Stored settings as the API shows them: every service level in the fixed order (a level missing
 * from an older row comes from the defaults), and the defaults for a part that is missing.
 */
export function readSettings(stored: Partial<TruckingSettingsInput> | null): TruckingSettingsInput {
  if (!stored) return DEFAULT_SETTINGS;
  const levels = Array.isArray(stored.serviceLevels) ? stored.serviceLevels : [];
  return {
    serviceLevels: DEFAULT_SERVICE_LEVELS.map((d) => {
      const saved = levels.find((l) => l.code === d.code);
      return saved ? withCurrentLabel(saved, d) : d;
    }),
    vehicleTypes: Array.isArray(stored.vehicleTypes) ? stored.vehicleTypes : DEFAULT_VEHICLE_TYPES,
    factors: stored.factors ?? DEFAULT_FACTORS,
    marginFloor: stored.marginFloor ?? DEFAULT_MARGIN_FLOOR,
    transportOrder: stored.transportOrder ?? DEFAULT_TRANSPORT_ORDER,
    hub: stored.hub ?? EMPTY_HUB,
    waitingFreeTime: stored.waitingFreeTime ?? DEFAULT_WAITING_FREE_TIME,
    adrSafetyAdviser: stored.adrSafetyAdviser ?? NO_SAFETY_ADVISER,
    carrierConditions: stored.carrierConditions ?? NO_CONDITIONS,
  };
}

/** The parts that differ between two settings, with their before and after (for the event log). */
export function settingsChanges(before: TruckingSettingsInput, after: TruckingSettingsInput): Record<string, { before: unknown; after: unknown }> {
  const changes: Record<string, { before: unknown; after: unknown }> = {};
  for (const key of Object.keys(after) as (keyof TruckingSettingsInput)[]) {
    if (sameValue(before[key], after[key])) continue;
    changes[key] = { before: before[key], after: after[key] };
  }
  return changes;
}

/**
 * The same value whatever the order of an object's keys: the stored jsonb comes back in Postgres' key order, the
 * cleaned input in the code's, so a save of the very same settings was a change (TRC-2540). Arrays keep their order.
 */
const sameValue = (a: unknown, b: unknown) => JSON.stringify(sortedKeys(a)) === JSON.stringify(sortedKeys(b));
const sortedKeys = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(sortedKeys)
    : v && typeof v === "object"
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, sortedKeys((v as Record<string, unknown>)[k])]),
        )
      : v;

/** A vehicle type chosen for a trip: one of the trucking settings, and switched on there. */
export function assertVehicleInUse(types: readonly VehicleTypeSetting[], code: string): void {
  const v = types.find((x) => x.code === code);
  if (!v) throw APIError.invalidArgument("Unknown vehicle type");
  if (!v.active) throw APIError.failedPrecondition(`Vehicle type ${v.label} is switched off in the trucking settings`);
}
