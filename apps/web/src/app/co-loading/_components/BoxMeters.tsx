import { WarningOutlined } from "@ant-design/icons";
import { CARD, HINT, KPI_VALUE, LABEL_TEXT } from "@/styles/ui";
import { breakEvenMark, containerMeterWords, meterBar, meterScale, meterTone, meterWords, nonStackableWords, notInContainersWords, usedOfLimit, waitingPartWords, type BoxMeter, type BoxUtilization, type MeterKind } from "../_lib/boxUtilization";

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
export function Meter({ kind, meter, capacity, breakEvenOfLoaded, pooled = "" }: { kind: MeterKind; meter: BoxMeter; capacity: NonNullable<BoxUtilization["capacity"]>; breakEvenOfLoaded?: number | null; /** Of several containers: what the figure is of (pooledWords). */ pooled?: string }) {
  // For managers: where the sailing covers its box costs, with the same mix of cargo (Earnings).
  const breakEven = breakEvenMark(kind, meter, breakEvenOfLoaded);
  const tone = meterTone(meter);
  const bar = meterBar(meter);
  const words = [meterWords(kind, meter, capacity), waitingPartWords(kind, meter)].filter(Boolean).join(" · ");
  return (
    <section className={`${CARD} flex flex-col gap-2 px-5 py-4`} aria-label={METER_TITLE[kind]}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div>
          <div className={LABEL_TEXT}>
            {METER_TITLE[kind]}
            {pooled && <span className="font-normal normal-case tracking-normal text-slate-500"> · {pooled}</span>}
          </div>
          <div className={KPI_VALUE}>{usedOfLimit(kind, meter)}</div>
        </div>
        <div className="text-right">
          <div className={`${KPI_VALUE} ${tone === "red" ? "!text-red-600" : ""}`}>{meter.pct}%{kind === "volume" && meter.nonStackable ? " by cbm" : ""}</div>
          {/* A second, lighter figure (Council Outlay 19, W8): cargo nothing may stand on counted to the roof. Nothing is judged by it. */}
          {nonStackableWords(meter) && (
            <div className="text-[12px] text-slate-500 tabular-nums" title="Each colli nothing may stand on counted up to the roof, as the room above it stays empty. To read only: the box is not called full by it.">
              {nonStackableWords(meter)}
            </div>
          )}
        </div>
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

/** One container's volume or weight: its figures, a bar, and how it stands in words. */
function ContainerLine({ kind, meter }: { kind: MeterKind; meter: BoxMeter | null }) {
  if (!meter) return <p className="m-0 text-[12px] text-slate-500">{METER_TITLE[kind]}: no limit known for this type</p>;
  const tone = meterTone(meter);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-[12px] tabular-nums">
        <span className="text-slate-700">
          <span className="font-medium">{METER_TITLE[kind]}</span> {usedOfLimit(kind, meter)}
        </span>
        <span className={`font-semibold ${WORDS_TONE[tone]}`}>{meter.pct}%</span>
      </div>
      <span className="relative h-2 overflow-hidden rounded-full bg-slate-100" aria-hidden>
        {/* The width is the figure itself: the only inline style. */}
        <span className={`absolute inset-y-0 left-0 rounded-full ${BAR_TONE[tone]}`} style={{ width: `${Math.min(100, meter.pct)}%` }} />
      </span>
      <span className={`text-[12px] ${WORDS_TONE[tone]}`}>{containerMeterWords(kind, meter)}</span>
    </div>
  );
}

/** Each container's own pair of meters (Council Outlay 19, W5), once the Master Job says which shipment is in which. */
export function ContainerMeters({ per }: { per: NonNullable<BoxUtilization["perContainer"]> }) {
  const left = notInContainersWords(per);
  return (
    <section className={`${CARD} flex flex-col gap-3 px-5 py-4`} aria-label="Each container">
      <div className={LABEL_TEXT}>Each container, as the Master Job has it</div>
      <ul className="m-0 grid list-none grid-cols-1 gap-x-8 gap-y-4 p-0 md:grid-cols-2">
        {per.containers.map((c, index) => (
          <li key={`${c.containerNumber}-${index}`} className="flex flex-col gap-2">
            <div className="text-[13px] font-semibold text-slate-900">
              {c.containerNumber || `Container ${index + 1} (no number yet)`}
              <span className="font-normal text-slate-500">
                {" "}
                · {c.containerType} · {c.shipments} {c.shipments === 1 ? "shipment" : "shipments"}
              </span>
            </div>
            <ContainerLine kind="volume" meter={c.volume} />
            <ContainerLine kind="weight" meter={c.weight} />
          </li>
        ))}
      </ul>
      {left && <p className="m-0 text-[12px] text-amber-700">{left}</p>}
    </section>
  );
}
