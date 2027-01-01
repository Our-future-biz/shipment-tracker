import type { BoardShow, TodayCount } from "../_lib/today";

const TONE = { red: "text-red-600", amber: "text-amber-700", slate: "text-slate-900" } as const;

// "Today" on the Co-Loading page (Council Outlay 19, K4): what waits this morning, as six counts. A click opens the sailings
// to come with only those; another click on the same one shows all again. A count that is not known is a dash, never a 0.
export function TodayStrip({ counts, picked, onPick }: { counts: TodayCount[]; picked: BoardShow | null; onPick: (show: BoardShow | null) => void }) {
  return (
    <section aria-label="Today" className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
      {counts.map((c) => {
        const on = picked === c.key;
        return (
          <button
            key={c.key}
            type="button"
            aria-pressed={on}
            title={c.hint}
            onClick={() => onPick(on ? null : c.key)}
            className={`flex min-w-0 cursor-pointer flex-col items-start rounded-xl border px-3.5 py-2.5 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
              on ? "border-indigo-500 bg-indigo-50" : "border-slate-200 bg-white hover:border-indigo-300 hover:bg-indigo-50/40"
            }`}
          >
            <span className={`text-[20px] font-semibold leading-6 tabular-nums ${c.n ? TONE[c.tone] : "text-slate-400"}`}>{c.n ?? "—"}</span>
            <span className="text-[12px] text-slate-600">{c.label}</span>
          </button>
        );
      })}
    </section>
  );
}
