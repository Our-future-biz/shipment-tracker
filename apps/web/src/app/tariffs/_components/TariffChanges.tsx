import type { interfaces } from "@/lib/api/client";
import { formatDateTime } from "@/lib/date";

interface TariffChangesProps {
  /** Newest first */
  changes: interfaces.TariffChange[];
}

/** Who changed a tariff or the dates of its versions, when and how. */
export const TariffChanges = ({ changes }: TariffChangesProps) => (
  <ul className="m-0 p-0 list-none flex flex-col gap-1.5 text-[13px]">
    {changes.map((c, i) => (
      <li key={i} className="flex flex-wrap gap-x-2 min-w-0">
        <span className="shrink-0 tabular-nums text-slate-500">
          {formatDateTime(c.at)}
          {c.by && ` · ${c.by}`}
        </span>
        <span className="min-w-0 break-words text-slate-900">{c.what}</span>
      </li>
    ))}
  </ul>
);
