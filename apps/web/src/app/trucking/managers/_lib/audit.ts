import type { TruckingAudit, TruckingAuditKey, TruckingAuditList } from "@/hooks/useTruckingManagersAudit";
import { formatDate } from "@/lib/date";

// The audit line of Trucking → Managers (Council Outlay 16, step 7) and its dialog, of the last days or of any period
// (Owl Council 4, K25). What each figure counts, and what it is called, is the server's to say (apps/api
// trucking/lib/managersAudit AUDIT_LABELS).

export type AuditPeriod = { from: string; to: string } | null;

/** "last 7 days"; "01.12.2026 – 15.12.2026" of a period, one day once. */
export const periodText = (period: AuditPeriod, days: number): string =>
  !period ? `last ${days} days` : period.from === period.to ? formatDate(period.from) : `${formatDate(period.from)} – ${formatDate(period.to)}`;

/** Under the dialog's title: how many rows, and that only the newest are listed when there were more. */
export const auditNote = ({ rows, capped }: { rows: readonly unknown[]; capped: boolean }): string =>
  capped ? `The newest ${rows.length} are listed: there were more. The Excel has up to 10,000` : `${rows.length} ${rows.length === 1 ? "row" : "rows"}`;

/** The figures to choose from: everything, then each with something in the period; the chosen one stays, also with nothing in it. */
export function figureOptions(list: Pick<TruckingAuditList, "figures"> | null, line: TruckingAudit, chosen: TruckingAuditKey | null): { value: string; label: string }[] {
  const figures = list?.figures ?? line.items;
  const kept = chosen && !figures.some((f) => f.key === chosen) ? line.items.filter((f) => f.key === chosen).map((f) => ({ ...f, count: 0 })) : [];
  return [{ value: "", label: "Everything the audit counts" }, ...[...figures, ...kept].map((f) => ({ value: f.key, label: `${f.label} (${f.count})` }))];
}

/** What a row is counted as, when every figure is listed together. */
export const countedAs = (keys: readonly TruckingAuditKey[], figures: TruckingAuditList["figures"]): string =>
  keys.flatMap((k) => figures.find((f) => f.key === k)?.label ?? []).join("; ");
