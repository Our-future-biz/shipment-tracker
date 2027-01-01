import { formatDate } from "@/lib/date";
import { CUTOFF_TONE, cutoffState, cutoffText, cutoffWords } from "../_lib/sailings";

/**
 * A sailing's two cut-offs in a list (Council Outlay 19, K12): the day and hour its cargo must be in by, how near that is, and
 * the documents' below it. `gone`: it has left, so neither is counted down.
 */
export function CutoffCell({ sailing: s, today, gone = false, dayWords = formatDate }: { sailing: { cutoffDate: string | null; cutoffTime?: string; docsCutoffDate?: string | null; docsCutoffTime?: string }; today: string; gone?: boolean; dayWords?: (day: string) => string }) {
  const near = gone ? "" : cutoffWords(s.cutoffDate, today);
  return (
    <>
      {cutoffText(s.cutoffDate, s.cutoffTime, dayWords) || "—"}
      {near && <span className={`block text-[11px] font-medium ${CUTOFF_TONE[cutoffState(s.cutoffDate, today, s.cutoffTime)]}`}>{near}</span>}
      {s.docsCutoffDate && <span className="block text-[11px] text-slate-500">documents {cutoffText(s.docsCutoffDate, s.docsCutoffTime, dayWords)}</span>}
    </>
  );
}
