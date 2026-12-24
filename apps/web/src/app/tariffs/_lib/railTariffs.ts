import { formatDate, formatDateTime } from "@/lib/date";
import { sizeOverLimit } from "@/lib/files";
import type { interfaces } from "@/lib/api/client";
import { formatNumber } from "@/lib/number";
import { TARIFF_PAGES } from "./tariffPages";

// Pure helpers of the rail tariff pages: how a version, its status and its validity read, the ports
// and directions a tariff can be for, and the check of a chosen file before it is uploaded.

export const railOperatorHref = (customerId: string) => `${TARIFF_PAGES.railOperators.path}/${customerId}`;
export const railVersionHref = (customerId: string, versionId: string) => `${railOperatorHref(customerId)}/versions/${versionId}`;

export const TARIFF_FILE_ACCEPT = ".xlsx,.xlsm,.csv";
export const TARIFF_FILE_MAX_BYTES = 10 * 1024 * 1024;

/** Why a chosen file cannot be uploaded, or null when it can: an Excel or CSV file of at most 10 MB. */
export function tariffFileProblem(file: { name: string; size: number }): string | null {
  const ext = file.name.toLowerCase().split(".").pop() ?? "";
  if (ext === "xls") return "This is an old Excel file (.xls). Open it in Excel, save it as .xlsx and upload that.";
  if (!["xlsx", "xlsm", "csv"].includes(ext)) return "Choose an Excel file (.xlsx) or a CSV file.";
  if (file.size <= 0) return "The file is empty.";
  if (file.size > TARIFF_FILE_MAX_BYTES) return `The file is ${sizeOverLimit(file.size)}; the limit is 10 MB.`;
  return null;
}

/** A version's status as a Pill: its words and its tone. */
export const STATUS_CHIP: Record<interfaces.SupplierTariffStatus, { label: string; tone: "amber" | "green" | "slate" }> = {
  draft: { label: "Draft", tone: "amber" },
  active: { label: "Active", tone: "green" },
  superseded: { label: "Replaced", tone: "slate" },
};

export const LAYOUT_SOURCE_LABEL: Record<interfaces.LayoutSource, string> = {
  ai: "Read by AI",
  remembered: "Read by AI, guided by the last approved version",
  edited: "Layout corrected by hand",
};

/** The sea ports a tariff can be for, in the order they are offered (the API keeps the same list). */
export const TARIFF_PORTS: { code: interfaces.TariffPortCode; name: string }[] = [
  { code: "BEANR", name: "Antwerp" },
  { code: "NLRTM", name: "Rotterdam" },
  { code: "DEHAM", name: "Hamburg" },
  { code: "DEBRV", name: "Bremerhaven" },
  { code: "DEWVN", name: "Wilhelmshaven" },
  { code: "SIKOP", name: "Koper" },
];

export const DIRECTIONS: { value: interfaces.RailDirection; label: string; hint: string }[] = [
  { value: "import", label: "Import", hint: "port → inland" },
  { value: "export", label: "Export", hint: "inland → port" },
];

/** "Hamburg, Bremerhaven"; a code not in the list shows as it is. */
export const portsText = (codes: readonly string[]) => codes.map((c) => TARIFF_PORTS.find((p) => p.code === c)?.name ?? c).join(", ");

/** "Import", "Export" or "Import & export". */
export function directionsText(directions: readonly interfaces.RailDirection[]): string {
  const labels = DIRECTIONS.filter((d) => directions.includes(d.value)).map((d) => d.label);
  return labels.length === 2 ? "Import & export" : (labels[0] ?? "");
}

/** What a tariff is for, as a tariff picker shows it: "Hamburg, Bremerhaven · Import & export". */
export const tariffForText = (t: { ports: readonly string[]; directions: readonly interfaces.RailDirection[] }) =>
  [portsText(t.ports), directionsText(t.directions)].filter(Boolean).join(" · ");

/** What keeps a tariff's ports and directions from being saved, in words; null when they can be. */
export function portsAndDirectionsProblem(t: { ports: readonly string[]; directions: readonly string[] }): string | null {
  if (!t.ports.length) return "Choose at least one port";
  if (!t.directions.length) return "Choose import, export or both";
  return null;
}

/** "v3" */
export const versionLabel = (v: Pick<interfaces.SupplierTariffVersion, "versionNo">) => `v${v.versionNo}`;

/** "01.01.2026 – 31.12.2026", "from 01.01.2026", or "No dates" */
export function validityText(v: { validFrom: string | null; validTo: string | null }): string {
  if (v.validFrom && v.validTo) return `${formatDate(v.validFrom)} – ${formatDate(v.validTo)}`;
  if (v.validFrom) return `from ${formatDate(v.validFrom)}`;
  if (v.validTo) return `until ${formatDate(v.validTo)}`;
  return "No dates";
}

/** Why an approved version's new dates cannot be saved as they are; null when they can. */
export function datesProblem(dates: { validFrom: string | null; validTo: string | null }, saved: { validFrom: string | null; validTo: string | null }): string | null {
  if (!dates.validFrom) return "Pick the start date";
  if (dates.validTo && dates.validTo < dates.validFrom) return "The end date is before the start date";
  if (dates.validFrom === saved.validFrom && dates.validTo === saved.validTo) return "Nothing changed yet";
  return null;
}

/** How a tariff's date is shown (the first), and how it may be typed: 01.03.2027, 1.3.2027, 1. 3. 2027. */
export const DAY_FORMATS = ["DD.MM.YYYY", "D.M.YYYY", "D. M. YYYY", "DD.M.YYYY", "D.MM.YYYY"];

/** Whether a version prices on `day` (YYYY-MM-DD): active and within its dates. */
export const pricesOn = (v: Pick<interfaces.SupplierTariffVersion, "status" | "validFrom" | "validTo">, day: string) =>
  v.status === "active" && (v.validFrom ?? "") <= day && (v.validTo === null || v.validTo >= day);

/** Beside "Active", what keeps an approved version from pricing on `day`: "ended" or "starts later"; null when it prices, or is not approved. */
export const pricingNote = (v: Pick<interfaces.SupplierTariffVersion, "status" | "validFrom" | "validTo">, day: string): string | null =>
  v.status !== "active" || pricesOn(v, day) ? null : (v.validFrom ?? "") > day ? "starts later" : "ended";

/** What approving a version does to the tariff's other ones, as the server does it (tariffs lib/versionGiveWay). */
export function approveText(v: { validFrom: string | null; validTo: string | null }): string {
  const from = formatDate(v.validFrom);
  const to = formatDate(v.validTo);
  if (!to) {
    return `It prices from ${from} with no end date. An active version of this tariff that started earlier ends the day before; one that starts on that day or later is replaced.`;
  }
  return (
    `It prices from ${from} to ${to}. An active version of this tariff that started earlier ends the day before; one that runs on after ${to} starts the day after it; ` +
    `one wholly within these dates is replaced; one outside them stays as it is. If one version both started earlier and runs on after ${to}, the approval is refused: it would be split in two.`
  );
}

/** How the Customer Database has a supplier: in use or not, and "" when approved, else "pending" or "declined". */
export interface SupplierStanding {
  inUse: boolean;
  approvalStatus: string;
}

/** Why a supplier's prices are not offered on quotes, as the lists mark it; null when they are. */
export function notOfferedMark(s: SupplierStanding): "Not in use" | "Declined" | "Waiting for approval" | null {
  if (!s.inUse) return "Not in use";
  if (!s.approvalStatus) return null;
  return s.approvalStatus === "declined" ? "Declined" : "Waiting for approval";
}

/** "1 error", "2 errors", "1,250 warnings" */
export const countText = (n: number, one: string) => `${formatNumber(n)} ${one}${n === 1 ? "" : "s"}`;

// Ticks are a set: unticked and ticked again, a port comes last in the list.
const inOrder = (value: unknown) => (Array.isArray(value) ? [...value].sort() : value);

/** Whether an edited tariff says the same as the saved one: its name, and what it is for whatever the order it was ticked in. */
export function sameTariffFields(a: { name: string; fields: object }, b: { name: string; fields: object }): boolean {
  const text = (t: { name: string; fields: object }) => JSON.stringify([t.name.trim(), Object.entries(t.fields).map(([key, value]) => [key, inOrder(value)])]);
  return text(a) === text(b);
}

/** How a tariff picker tells apart tariffs of one name: its newest version, "v3 from 02.01.2026 14:05, valid 01.01.2026 – 31.12.2026". */
export function newestVersionText(versions: readonly Pick<interfaces.SupplierTariffVersion, "versionNo" | "createdAt" | "validFrom" | "validTo">[]): string {
  const newest = versions[0];
  if (!newest) return "no versions";
  const validity = validityText(newest);
  return `${versionLabel(newest)} uploaded ${formatDateTime(newest.createdAt)}, ${newest.validFrom || newest.validTo ? `valid ${validity}` : "no dates"}`;
}

/** A band as people say it: "20' up to 14 t", "21–29' up to 32 t", "40' any weight". */
export function bandText(b: Pick<interfaces.RailBand, "minLengthFt" | "maxLengthFt" | "maxGrossTonnes">): string {
  const length = b.minLengthFt === b.maxLengthFt ? `${b.minLengthFt}'` : `${b.minLengthFt}–${b.maxLengthFt}'`;
  return `${length} ${b.maxGrossTonnes === null ? "any weight" : `up to ${b.maxGrossTonnes} t`}`;
}
