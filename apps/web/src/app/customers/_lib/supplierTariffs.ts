import type { interfaces } from "@/lib/api/client";
import type { KpiTone } from "@/components/KpiTile";
import { addDays, formatDate } from "@/lib/date";
import { SUPPLIER_RULES, type SupplierTariffSummary } from "./supplierAttention";

// What a supplier's page says of the tariffs Tariffs holds from it: which are approved and not over, what
// its tile shows, and the warning before they stop being offered. Pure, over what the page has loaded.

/** An approved tariff that is not over: named before its supplier loses the role, or is deleted. */
export interface ValidTariff {
  name: string;
  /** Its last approved day (YYYY-MM-DD); null when it never ends. */
  validTo: string | null;
}

/** A tariff as every kind of supplier page lists it. */
type ListedTariff = {
  name: string;
  /** What it is for: rail by port and direction, haulage by freight, a shipping line's by direction. */
  ports?: string[];
  directions?: string[];
  freightModes?: string[];
  versions: Pick<interfaces.SupplierTariffVersion, "status" | "validFrom" | "validTo">[];
};

/** The tariffs with an approved version that is not over, one that only starts later counted. */
export function validTariffsOf(tariffs: readonly ListedTariff[], today: string): ValidTariff[] {
  return tariffs.flatMap((tariff) => {
    const ends = tariff.versions.filter((v) => v.status === "active" && (v.validTo === null || v.validTo >= today)).map((v) => v.validTo);
    if (!ends.length) return [];
    return [{ name: tariff.name, validTo: ends.includes(null) ? null : (ends.sort().at(-1) ?? null) }];
  });
}

// Whether a tariff carries on what another is for: itself, or one for all its ports, directions and freights.
// Two of a shipping line are never told apart by what they are for, so there only the tariff itself does.
function carriesOn(next: ListedTariff, ending: ListedTariff): boolean {
  if (next === ending) return true;
  if (!ending.ports?.length && !ending.freightModes?.length) return false;
  const holds = (all: string[] = [], needed: string[] = []) => needed.every((one) => all.includes(one));
  return holds(next.ports, ending.ports) && holds(next.directions, ending.directions) && holds(next.freightModes, ending.freightModes);
}

/**
 * The first day after a gap an approved version starts on, the covered days being over; null when none does.
 * Only of the tariffs that end then, or of one that is for the same: another port's next version is no renewal.
 */
export function nextStartAfter(tariffs: readonly ListedTariff[], coveredUntil: string | null): string | null {
  if (!coveredUntil) return null;
  const ending = tariffs.filter((tariff) => tariff.versions.some((v) => v.status === "active" && v.validTo === coveredUntil));
  const starts = tariffs
    .filter((tariff) => ending.some((end) => carriesOn(tariff, end)))
    .flatMap((tariff) => tariff.versions)
    .filter((v) => v.status === "active" && v.validFrom !== null && v.validFrom > coveredUntil)
    .map((v) => v.validFrom!);
  return starts.sort()[0] ?? null;
}

/**
 * The "Tariffs valid today" tile, all the supplier's roles together: green only when every role has a tariff
 * pricing today, and naming those that have none.
 */
export function supplierTariffTile(summaries: readonly SupplierTariffSummary[], today: string): { value: string; tone: KpiTone; note?: string } {
  const active = summaries.reduce((sum, t) => sum + t.activeCount, 0);
  if (active === 0) return { value: "None valid", tone: "red" };
  const without = summaries.filter((t) => t.activeCount === 0).map((t) => `no ${t.label.toLowerCase()}`);
  // How far its tariffs reach without a gap, follow-on versions counted (R8).
  const ends = summaries.map((t) => t.coveredUntil).filter((d): d is string => !!d).sort()[0];
  const soon = !!ends && ends <= addDays(today, SUPPLIER_RULES.endingWithinDays);
  const note = [...(ends ? [`to ${formatDate(ends)}`] : []), ...without].join(" · ");
  return { value: String(active), tone: soon || without.length ? "amber" : "green", ...(note ? { note } : {}) };
}

const NAMED_TARIFFS = 5;

/**
 * What the user is told before the supplier loses a role or is deleted, when approved tariffs stop being
 * offered with it. "" when it has none; `known` is false while its tariffs are not read.
 */
export function tariffsLostWarning(tariffs: readonly ValidTariff[], known: boolean): string {
  if (!known) return "Its tariffs are not read (yet): any valid ones stop being offered on quotes.";
  if (!tariffs.length) return "";
  const named = tariffs.slice(0, NAMED_TARIFFS).map((t) => `${t.name} (${t.validTo ? `valid to ${formatDate(t.validTo)}` : "no end date"})`);
  const more = tariffs.length > NAMED_TARIFFS ? ` and ${tariffs.length - NAMED_TARIFFS} more` : "";
  return `${tariffs.length === 1 ? "This valid tariff stops" : "These valid tariffs stop"} being offered on quotes: ${named.join(", ")}${more}.`;
}
