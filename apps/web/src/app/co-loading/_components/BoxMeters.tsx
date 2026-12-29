import { WarningOutlined } from "@ant-design/icons";
import { CARD, HINT, KPI_VALUE, LABEL_TEXT } from "@/styles/ui";
import { breakEvenMark, meterBar, meterScale, meterTone, meterWords, usedOfLimit, waitingPartWords, type BoxMeter, type BoxUtilization, type MeterKind } from "../_lib/boxUtilization";

// A sailing's box by volume and by weight, as Box utilization and the agent portal both draw it.

const BAR_TONE = { indigo: "bg-indigo-500", amber: "bg-amber-500", red: "bg-red-500" } as const;
const WORDS_TONE = { indigo: "text-slate-700", amber: "text-amber-700", red: "text-red-600" } as const;
const METER_TITLE: Record<MeterKind, string> = { volume: "Volume", weight: "Weight" };

/** A meter that cannot be drawn for this container type, with the reason and the plain total. */
export function NoMeter({ kind, total, reason }: { kind: MeterKind; total: string; reason: string }) {
  return (
    <section className={`${CARD} flex flex-col gap-1.5 px-5 py-4`} aria-label={METER_TITLE[kind]}>
      <div className={LABEL_TEXT}>{METER_TITLE[kind]}</div>
      <div className={KPI_VALUE}>{total}</div>
      <p className={`${HINT} m-0`}>{reason}</p>
    </section>
  );
}

/**
 * One meter of the box: what is used of its limit, as a figure, a percentage, a bar and a sentence.
 * The bar runs to the most the box can ever take, with the limit as a mark on it, so "over the plan
 * but still loadable" and "more than the box takes" look different. Colour repeats what the words say.
 */
export function Meter({ kind, meter, capacity, breakEvenOfLoaded }: { kind: MeterKind; meter: BoxMeter; capacity: NonNullable<BoxUtilization["capacity"]>; breakEvenOfLoaded?: number | null }) {
  // For managers: where the sailing covers its box costs, with the same mix of cargo (Earnings).
  const breakEven = breakEvenMark(kind, meter, breakEvenOfLoaded);
  const tone = meterTone(meter);
  const bar = meterBar(meter);
  const words = [meterWords(kind, meter, capacity), waitingPartWords(kind, meter)].filter(Boolean).join(" · ");
  return (
    <section className={`${CARD} flex flex-col gap-2 px-5 py-4`} aria-label={METER_TITLE[kind]}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div>
          <div className={LABEL_TEXT}>{METER_TITLE[kind]}</div>
          <div className={KPI_VALUE}>{usedOfLimit(kind, meter)}</div>
        </div>
        <div className={`${KPI_VALUE} ${tone === "red" ? "!text-red-600" : ""}`}>{meter.pct}%</div>
      </div>
      <div
        className="relative h-3 rounded-full bg-slate-100"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.min(100, meter.pct)}
        aria-valuetext={`${METER_TITLE[kind]} ${usedOfLimit(kind, meter)}, ${meter.pct}%. ${words}`}
        aria-label={METER_TITLE[kind]}
      >
        {/* The bar's width and the mark's place are the figures themselves: the only inline styles. */}
        <span className={`absolute inset-y-0 left-0 rounded-full ${BAR_TONE[tone]}`} style={{ width: `${bar.filledPct}%` }} />
        <span className="absolute -inset-y-1 w-0.5 bg-slate-900" style={{ left: `${bar.limitPct}%` }} aria-hidden />
        {breakEven?.onBar && <span className="absolute -inset-y-1.5 w-0 border-l-2 border-dashed border-emerald-600" style={{ left: `${breakEven.pct}%` }} aria-hidden />}
      </div>
      <div className="flex flex-wrap justify-between gap-x-4 text-[12px] text-slate-500 tabular-nums">
        <span>
          The mark is the limit
          {breakEven && <span className="text-emerald-700"> · {breakEven.onBar ? "dashed: " : ""}{breakEven.words}</span>}
        </span>
        <span>{meterScale(kind, capacity)}</span>
      </div>
      <p className={`m-0 flex items-start gap-1.5 text-[13px] font-medium ${WORDS_TONE[tone]}`}>
        {tone !== "indigo" && <WarningOutlined className="mt-0.5" aria-hidden />}
        <span>{words}</span>
      </p>
    </section>
  );
}
