import type { ScreeningClearing } from "../../customers/interfaces/interfaces";
import type { TruckingAuditFigure, TruckingAuditKey, TruckingAuditRow } from "../interfaces/managers.interfaces";
import type { AuditEvent } from "../repositories/event.repository";
import { formatDay } from "./format";
import { monthName } from "./managersMoney";

// The audit line of Trucking → Managers (Council Outlay 16, step 7, D34 (a)): what managers decided or overrode in the
// last 7 days, and who, when, on what and why behind each figure. It lists, it does not judge. Pure; which events a
// figure counts is repositories/event.repository AUDIT.

export const AUDIT_DAYS = 7;
export const AUDIT_LIST_LIMIT = 200;
/** Rows of the Excel copy. */
export const AUDIT_EXPORT_LIMIT = 10_000;

/** What each figure is called, in the order the line shows them: the jobs, the money, then the hauliers, prices and settings. */
export const AUDIT_LABELS: Record<TruckingAuditKey, string> = {
  margin_approved: "Margins approved below the floor",
  margin_refused: "Margins refused, not at this price",
  cover_released: "Goods released above a haulier's cover",
  price_after_order: "Buy prices changed after the order",
  sanctions_override: "Stamped despite a sanctions match",
  sanctions_cleared: "Sanctions matches cleared",
  blocked_override: "Stamped for a blocked haulier that had not confirmed",
  papers_override: "Confirmed or loaded although the haulier's papers ended",
  stamp_voided: "Stamps voided",
  stamp_backdated: "Stamps given an earlier day",
  pod_without_file: "PODs received without a file",
  pod_over_remarks: "PODs called clean over the haulier's remarks",
  pod_replaced: "PODs replaced",
  return_undone: "Returns to the sender undone",
  notice_cleared: "Notices cleared",
  charges_set: "Cancellation and return charges set or waived",
  cost_absorbed: "Costs absorbed",
  haulier_extra: "Hauliers paid extra",
  invoice_approved: "Haulier invoices approved by a manager",
  invoice_auto_approved: "Haulier invoices the app approved by itself",
  invoice_rejected: "Haulier invoices rejected",
  paid_although: "Haulier invoices paid despite a warning",
  payment_taken_back: "Payments taken back",
  pohoda_by_hand: "Pohoda marked by hand",
  month_closed: "Months closed",
  internal_reversed: "Internal charges reversed",
  haulier_approved: "Hauliers approved",
  haulier_blocked: "Hauliers blocked",
  haulier_unblocked: "Hauliers unblocked",
  bank_account_changed: "Haulier bank accounts changed",
  tariff_activated: "Tariff prices activated or changed",
  tariff_discarded: "Tariff drafts discarded",
  settings_changed: "Settings or fuel index changed",
};
export const AUDIT_KEYS = Object.keys(AUDIT_LABELS) as TruckingAuditKey[];

/** The figures with something in them, in order. */
export const auditFigures = (counts: Partial<Record<TruckingAuditKey, number>>): TruckingAuditFigure[] =>
  AUDIT_KEYS.flatMap((key) => (counts[key] ? [{ key, label: AUDIT_LABELS[key], count: counts[key]! }] : []));

export interface AuditNames {
  /** By the haulier's company */
  hauliers: ReadonlyMap<string, string>;
  tariffs: ReadonlyMap<string, string>;
}

const words = (key: string) => key.replace(/([A-Z])/g, " $1").toLowerCase();
/** Settings whose key does not say it. */
const SETTING: Record<string, string> = { hub: "our warehouse", adrSafetyAdviser: "ADR safety adviser", factors: "chargeable weight factors", transportOrder: "transport order texts", waitingFreeTime: "free waiting time" };
/** Keys inside a setting that do not say it either. */
const PART: Record<string, string> = { percent: "%", minAmountCzk: "at least CZK", kgPerLdm: "kg per LDM", kgPerCbm: "kg per CBM", ltlMinutes: "LTL minutes", ftlMinutes: "FTL minutes", capacityLdm: "LDM", capacityKg: "kg", emailSubject: "e-mail subject", emailBody: "e-mail text" };
/** Who saved it and when are the row's own. */
const UNSAID = new Set(["savedAt", "savedBy"]);
const LONG_TEXT = 60;

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** A list of things with a code (service levels, vehicle types), by that code. */
const byCode = (v: unknown): unknown => (Array.isArray(v) && v.every((x) => isObject(x) && typeof x.code === "string") ? Object.fromEntries(v.map((x: Record<string, unknown>) => [x.code, x])) : v);
const nameIn = (v: unknown): string | null => (isObject(v) && typeof v.label === "string" ? v.label : null);
const valueText = (v: unknown) => (v === null || v === undefined || v === "" ? "not set" : v === true ? "yes" : v === false ? "no" : typeof v === "object" ? "a list" : String(v));

/** "margin floor: % 10 → 2": every value that differs, with what it was (Owl Council 4, m8); of a long text only that it changed. */
function settingText(name: string, before: unknown, after: unknown): string[] {
  const [a, b] = [byCode(before), byCode(after)];
  if (isObject(a) && isObject(b)) {
    return [...new Set([...Object.keys(a), ...Object.keys(b)])]
      .filter((k) => !UNSAID.has(k) && JSON.stringify(a[k]) !== JSON.stringify(b[k]))
      .flatMap((k) => settingText(`${name}${name.includes(": ") ? "," : ":"} ${nameIn(b[k]) ?? nameIn(a[k]) ?? PART[k] ?? words(k)}`, a[k], b[k]));
  }
  // Added or taken away as a whole: a vehicle type.
  if (isObject(a) || isObject(b)) return [`${name} ${isObject(b) ? "added" : "removed"}`];
  const [was, is] = [valueText(a), valueText(b)];
  return [Math.max(was.length, is.length) > LONG_TEXT || was === is ? `${name} changed` : `${name} ${was} → ${is}`];
}

const dayOr = (v: unknown, none: string) => (typeof v === "string" && v ? formatDay(v) : none);
const percent = (v: unknown) => (typeof v === "number" ? `${v} %` : "not set");

const priceText = (price: unknown): string => {
  const p = price as { total: number; currency: string } | null | undefined;
  return p ? `${p.total} ${p.currency}` : "none";
};

/** The sentence of the events whose history line is their changes. */
function changeText({ kind, payload: { changes } }: AuditEvent): string {
  switch (kind) {
    case "haulier_blocked":
      return `Blocked${changes.blockKind?.after ? ` (${String(changes.blockKind.after).toLowerCase()})` : ""}`;
    case "haulier_unblocked":
      return "Unblocked";
    case "tariff_version_activated":
      return `Version activated, valid from ${dayOr(changes.validFrom?.after, "today")}${changes.validTo?.after ? ` to ${dayOr(changes.validTo.after, "")}` : ""}`;
    case "tariff_version_discarded":
      return `Draft v${String(changes.versionNo?.before ?? "")} discarded`;
    case "tariff_updated":
      return `Discount ${percent(changes.discountPercent?.before)} → ${percent(changes.discountPercent?.after)}`;
    case "fuel_index_set":
      return Object.entries(changes).map(([month, c]) => `Fuel index ${monthName(month)}: ${percent(c.before)} → ${percent(c.after)}`).join("; ");
    case "settings_updated":
      return Object.entries(changes).flatMap(([key, c]) => settingText(SETTING[key] ?? words(key), c.before, c.after)).join("; ").replace(/^./, (c) => c.toUpperCase());
    default:
      return "";
  }
}

/** What an event is about, and where that opens. */
function about(e: AuditEvent, names: AuditNames): { ref: string; href: string } {
  const { facts, tariffId, versionId } = e.payload;
  if (typeof facts?.invoiceId === "string") return { ref: String(facts.invoiceNumber ?? "Invoice"), href: `/trucking/haulier-invoices/${facts.invoiceId}` };
  if (tariffId) return { ref: names.tariffs.get(tariffId) ?? "Tariff", href: `/trucking/tariffs/${tariffId}${versionId && e.kind === "tariff_version_activated" ? `/versions/${versionId}` : ""}` };
  // A trip's own price or cover; everything else with a trip is said of the consignment.
  const trip = e.tripId && { ref: e.tripRef ?? "Trip", href: `/trucking/trips/${e.tripId}` };
  if (trip && (e.kind === "trip_repriced" || e.kind === "trip_updated")) return trip;
  if (e.consignmentId) return { ref: e.consignmentRef ?? "Consignment", href: `/trucking/consignments/${e.consignmentId}` };
  if (trip) return trip;
  if (e.customerId) return { ref: names.hauliers.get(e.customerId) ?? "Haulier", href: `/trucking/hauliers/${e.customerId}` };
  if (e.kind === "internal_month_closed") return { ref: "Internal billing", href: `/trucking?tab=internalBilling&month=${String(facts?.month ?? "")}` };
  if (e.kind === "accrual_month_closed") return { ref: "Month-end", href: `/trucking?tab=reports&month=${String(facts?.month ?? "")}` };
  return { ref: e.kind === "fuel_index_set" ? "Fuel index" : "Trucking settings", href: "/trucking/settings" };
}

export function auditRow(e: AuditEvent, names: AuditNames): TruckingAuditRow {
  const reason = e.payload.reason?.trim() ?? "";
  let what = e.payload.summary?.trim() || changeText(e);
  // Most history lines end with the reason, which has a column of its own here.
  for (const end of [`: ${reason}`, ` — ${reason}`]) if (reason && what.endsWith(end)) what = what.slice(0, -end.length);
  // The history names only the new price.
  if (e.payload.facts?.afterOrder) what += `; the price before: ${priceText(e.payload.facts.priceBefore)}`;
  return { id: e.id, ...about(e, names), who: e.byName, at: e.at.toISOString(), what, reason, keys: e.keys };
}

/** A sanctions match set back to clear, in the Customer Database; `who`: their name, the e-mail when it is not known. */
export function clearingRow(c: ScreeningClearing, who: string): TruckingAuditRow {
  return {
    id: c.id,
    ref: c.companyName,
    href: `/customers/${c.customerId}`,
    who: who || c.by,
    at: c.at,
    what: `Sanctions screening set from ${c.before === "match" ? "a match" : "a possible match"} to clear${c.lists ? ` (${c.lists})` : ""}`,
    reason: c.note,
    keys: ["sanctions_cleared"],
  };
}
