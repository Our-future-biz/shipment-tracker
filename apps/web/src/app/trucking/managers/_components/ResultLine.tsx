"use client";

import Link from "next/link";
import { CockpitFigure, CockpitLine } from "@/components/cockpit/CockpitLine";
import { useTruckingManagersResult } from "@/hooks/useTruckingManagersResult";
import { formatDate } from "@/lib/date";
import { LINK } from "@/styles/ui";
import { RESULT_HREF, resultFigures } from "../_lib/result";

/** How the last 7 days went (Owl Council 4, K28), the whole company's whatever the page is narrowed to. */
export function ResultLine({ both }: { both: string }) {
  const { result, isError } = useTruckingManagersResult();
  if (!result && !isError) return null;
  return (
    <CockpitLine label={`Result · last 7 days${both}`}>
      {result ? (
        resultFigures(result).map((f) => (
          <span key={f.key} title={f.hint}>
            <CockpitFigure label={f.label} value={f.value} hot={f.bad} />
          </span>
        ))
      ) : (
        <span className="text-amber-700">Could not be read</span>
      )}
      <Link href={RESULT_HREF} title={result ? `${formatDate(result.from)} – ${formatDate(result.to)}` : undefined} className={LINK}>
        Open Reports
      </Link>
    </CockpitLine>
  );
}
