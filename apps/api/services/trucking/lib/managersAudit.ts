import type { TruckingAuditKey, TruckingAuditRow } from "../interfaces/managers.interfaces";
import type { AuditEvent } from "../repositories/event.repository";
import { formatDay } from "./format";
import { monthName } from "./managersMoney";

// The audit line of Trucking → Managers (Council Outlay 16, step 7, D34 (a)): what managers decided or overrode in the
// last 7 days, and who, when, on what and why behind each figure. It lists, it does not judge. Pure; which events a
// figure counts is repositories/event.repository AUDIT.

export const AUDIT_DAYS = 7;
export const AUDIT_LIST_LIMIT = 200;

/** In the order the line shows them: the jobs, the money, then the hauliers, prices and settings. */
export const AUDIT_KEYS = [
  "margin_approved",
  "margin_refused",
  "cover_released",
  "price_after_order",
  "sanctions_override",
  "blocked_override",
  "papers_override",
  "stamp_voided",
  "pod_without_file",
  "pod_over_remarks",
  "pod_replaced",
  "return_undone",
  "notice_cleared",
  "invoice_approved",
  "invoice_auto_approved",
  "invoice_rejected",
  "paid_although",
  "payment_taken_back",
  "pohoda_by_hand",
  "month_closed",
  "haulier_approved",
  "haulier_blocked",
  "haulier_unblocked",
  "tariff_activated",
  "tariff_discarded",
  "settings_changed",
] as const satisfies readonly TruckingAuditKey[];

export interface AuditNames {
  /** By the haulier's company */
  hauliers: ReadonlyMap<string, string>;
  tariffs: ReadonlyMap<string, string>;
}

const words = (key: string) => key.replace(/([A-Z])/g, " $1").toLowerCase();
/** Settings whose key does not say it. */
const SETTING: Record<string, string> = { hub: "our warehouse", adrSafetyAdviser: "ADR safety adviser", factors: "chargeable weight factors", transportOrder: "transport order texts", waitingFreeTime: "free waiting time" };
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
      return `Changed: ${Object.keys(changes).map((key) => SETTING[key] ?? words(key)).join(", ")}`;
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
  return { ref: e.kind === "fuel_index_set" ? "Fuel index" : "Trucking settings", href: "/trucking/settings" };
}

export function auditRow(e: AuditEvent, names: AuditNames): TruckingAuditRow {
  const reason = e.payload.reason?.trim() ?? "";
  let what = e.payload.summary?.trim() || changeText(e);
  // Most history lines end with the reason, which has a column of its own here.
  for (const end of [`: ${reason}`, ` — ${reason}`]) if (reason && what.endsWith(end)) what = what.slice(0, -end.length);
  // The history names only the new price.
  if (e.payload.facts?.afterOrder) what += `; the price before: ${priceText(e.payload.facts.priceBefore)}`;
  return { id: e.id, ...about(e, names), who: e.byName, at: e.at.toISOString(), what, reason };
}
