import { CountChip, SectionCard } from "@/components/SectionCard";
import type { interfaces } from "@/lib/api/client";
import { businessDateTime } from "@/lib/date";
import { HINT } from "@/styles/ui";

/** The dot before a history line, by what happened. */
const KIND_DOT: Record<string, string> = {
  created: "bg-slate-400",
  changed: "bg-indigo-400",
  stage: "bg-indigo-600",
  note: "bg-slate-400",
  check: "bg-emerald-500",
  linked: "bg-emerald-500",
  moved: "bg-amber-500",
  removed: "bg-red-400",
};

/** Everything that happened to a sailing, the latest first. No money. */
export function SailingHistoryCard({ history }: { history: readonly interfaces.SailingHistoryEntry[] }) {
  return (
      <SectionCard title="History" bodyClassName="p-0" extra={<CountChip count={history.length} />}>
        <ol className="m-0 list-none p-0">
          {history.map((entry, index) => (
            <li key={`${entry.at}-${index}`} className="flex items-baseline gap-3 border-b border-slate-100 px-4 py-2 last:border-b-0">
              <span className={`mt-1.5 h-2 w-2 shrink-0 self-start rounded-full ${KIND_DOT[entry.kind] ?? "bg-slate-400"}`} aria-hidden />
              {/* On a phone who and when stand under the text: beside it they left it one word a line (CO31-1257). */}
              <span className="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-3">
                <span className="min-w-0 break-words text-[13px] text-slate-800 sm:flex-1">{entry.text}</span>
                <span className="text-[12px] text-slate-500 tabular-nums sm:shrink-0 sm:whitespace-nowrap">
                  {entry.by ? `${entry.by} · ` : ""}
                  {businessDateTime(entry.at)}
                </span>
              </span>
            </li>
          ))}
        </ol>
        <p className={`${HINT} m-0 border-t border-slate-100 px-4 py-2.5`}>
          The latest first: the sailing&apos;s changes and stages, its ticks and note, and every shipment that came on, moved on or left. A container&apos;s box costs are not here: managers
          see them on Earnings.
        </p>
      </SectionCard>
  );
}
