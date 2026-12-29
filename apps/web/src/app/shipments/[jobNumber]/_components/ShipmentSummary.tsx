"use client";

import Link from "next/link";
import { getFieldValue, type ShipmentItem } from "@/hooks/useShipments";
import { useShipmentTasks } from "@/hooks/useShipmentTasks";
import { formatDate } from "@/lib/date";
import { loadTypeLabel } from "@/lib/enums";
import { StatusBadge } from "@/components/StatusBadge";
import { CopyButton } from "@/components/CopyButton";
import { LoadFailed } from "@/components/LoadFailed";
import { CUSTOMS_CLEARED, getActiveStage, getTasksForDirection } from "./taskDefinitions";
import { EMPTY, FACT_VALUE } from "./detailStyles";
import { SEA_STAGES, currentStageOf, modeLabel, progressStagesFor, type ProgressStage } from "../freightModeFields";
import { CARD, LABEL_TEXT, LINK, PAGE_TITLE, REF } from "@/styles/ui";

interface FactProps {
  label: string;
  className?: string;
  children: React.ReactNode;
}

// One fact of the summary: a small caps label over its value. On a wide screen nothing in the summary
// ever wraps (Martin's rule): label and value keep to one line each and are cut with "…" if a column is
// too narrow; the label's full text shows on hover. Below xl, where the columns are too narrow for a
// status or a name and a tablet has no hover, they wrap instead (CU30 N5).
function Fact({ label, className = "", children }: FactProps) {
  return (
    <div className={`min-w-0 ${className}`}>
      <div className={`${LABEL_TEXT} whitespace-nowrap max-xl:whitespace-normal truncate`} title={label}>{label}</div>
      <div className={FACT_VALUE}>{children}</div>
    </div>
  );
}

const dash = <span className={EMPTY}>—</span>;

/** A plain value that fades out instead of widening its column. */
const text = (v: string) => (v ? <span className="truncate" title={v}>{v}</span> : dash);

/**
 * The shipment at a glance, in the page header on every tab: which job it is, whose, how it
 * goes and where it is now; then from where to where, when, with whom and in what. Read-only:
 * every value is changed in the Shipment Details cards.
 */
export function ShipmentFacts({ shipment }: { shipment: ShipmentItem }) {
  const status = shipment.status ?? "";
  const job = shipment.jobNumber ?? shipment.id;
  const pod = getFieldValue(shipment, "pod");
  // In the words of the job's mode, as Shipment Details has them: an air job's airports (mock test S21-044).
  const label = (key: string, sea: string) => modeLabel(key, sea, shipment);

  return (
    // Two rows of six on a wide screen, lined up across both rows: Job, Trade Direction, Freight
    // Mode, Load Type, Customer, Shipment Status; then Port of Loading, ETD, Port of Discharge, ETA,
    // CFS, ETA Warehouse/HUB. Each column is at least as wide as its longest label (the last one as
    // the status badge), so nothing wraps at 1280px. The first column is never narrower than the job
    // number (they run up to CZPROJECT00000023). Below xl six columns would leave the others too
    // narrow for a date, so the job number has a row of its own there.
    <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-[minmax(max-content,1fr)_minmax(108px,1fr)_minmax(122px,1fr)_minmax(94px,1fr)_minmax(80px,1.4fr)_minmax(184px,1.2fr)] gap-x-6 xl:gap-x-4 2xl:gap-x-6 gap-y-3 xl:gap-y-1.5 xl:[&>*:not(:first-child)]:[contain:inline-size] xl:[&>*:nth-child(n+7)]:pt-1.5 xl:[&>*:nth-child(n+7)]:border-t xl:[&>*:nth-child(n+7)]:border-indigo-100">
      <Fact label="Job" className="col-span-full xl:col-span-1">
        {/* The job number is the page's title. */}
        <div className="flex items-center gap-1 min-w-0">
          <h1 className={`${PAGE_TITLE} ${REF} truncate`} title={job}>
            {job}
          </h1>
          <CopyButton text={job} what="job number" />
        </div>
      </Fact>
      <Fact label="Trade Direction">{text(getFieldValue(shipment, "tradeDirection"))}</Fact>
      <Fact label="Freight Mode">{text(getFieldValue(shipment, "freightMode"))}</Fact>
      {/* As the Overview and the grid show it: an air Full Load reads "Single Shipment". */}
      <Fact label="Load Type">{text(loadTypeLabel(shipment.loadType, shipment.freightMode))}</Fact>
      <Fact label="Customer">
        {shipment.customer ? (
          shipment.customerId ? (
            <Link href={`/customers/${shipment.customerId}`} className={`${LINK} truncate`} title={shipment.customer}>
              {shipment.customer}
            </Link>
          ) : (
            text(shipment.customer)
          )
        ) : (
          dash
        )}
      </Fact>
      <Fact label="Shipment Status">
        {status ? (
          // A block, not the pill's own flex box, which cuts a long status without the "…".
          <StatusBadge status={status} className="max-w-full truncate !inline-block" />
        ) : (
          dash
        )}
      </Fact>
      <Fact label={label("pol", "Port of Loading")}>{text(getFieldValue(shipment, "pol"))}</Fact>
      <Fact label="ETD Estimated">
        <span className="tabular-nums text-[14px] font-semibold">{formatDate(shipment.estimatedDeparture) || dash}</span>
      </Fact>
      <Fact label={label("pod", "Port of Discharge")}>
        <span className="min-w-0">
          {/* A block, so a long port is cut short rather than running into the ETA column. */}
          {pod ? <span className="block truncate" title={pod}>{pod}</span> : dash}
        </span>
      </Fact>
      <Fact label="ETA Estimated">
        <span className="tabular-nums text-[14px] font-semibold">{formatDate(shipment.estimatedArrival) || dash}</span>
      </Fact>
      {/* The container freight station the cargo goes through. */}
      <Fact label="CFS">{text(getFieldValue(shipment, "cfs"))}</Fact>
      <Fact label="ETA Warehouse/HUB">
        <span className="tabular-nums">{formatDate(getFieldValue(shipment, "etaWarehouse")) || dash}</span>
      </Fact>
    </div>
  );
}

/**
 * The shipment's progress through its stages, driven by the completed tasks and its dated facts
 * (either only pushes it forward). The stages follow how the job travels (progressStagesFor: no port
 * on a truck, an airport on air). Every segment is full length - solid indigo done, light indigo in
 * progress, grey not yet - so none reads as a percentage. The names sit centred above the bars, the
 * current one with a dot; the bars line up even when a name wraps.
 */
export function ShipmentProgress({ shipment }: { shipment: ShipmentItem }) {
  const { byKey, loadError, reload } = useShipmentTasks(shipment.id);
  const taskList = getTasksForDirection(shipment.tradeDirection, shipment.freightMode, shipment.department);
  const activeIndex = getActiveStage(taskList, (key) => !!byKey.get(key)?.completed, shipment);
  const stages = progressStagesFor(shipment);
  // Which fact a stage rests on, when it rests on one, by its place among the six.
  const factAt: Record<number, string> = {
    2: shipment.actualDeparture ? `ATD ${formatDate(shipment.actualDeparture)}` : "",
    3: shipment.actualArrival ? `ATA ${formatDate(shipment.actualArrival)}` : "",
    // Only once the stage is done: an export is cleared before it sails, which says nothing of its stage (getStageFromFacts).
    4: shipment.customsStatus === CUSTOMS_CLEARED && activeIndex > 4 ? CUSTOMS_CLEARED : "",
    5: shipment.actualDeliveryDate ? `Delivered ${formatDate(shipment.actualDeliveryDate)}` : "",
  };
  const factOf = Object.fromEntries(stages.map((s) => [s.label, factAt[s.index] ?? ""]));

  // Without the ticks the bar would stand a step or more back.
  if (loadError) {
    return (
      <div className={`${CARD} px-5 py-3`}>
        <LoadFailed what="the shipment's progress" error={loadError} onRetry={() => void reload()} />
      </div>
    );
  }
  return <ProgressStages activeIndex={activeIndex} factOf={factOf} ariaLabel="Shipment progress" stages={stages} />;
}

interface ProgressStagesProps {
  /** The stage in progress, by its place among the six (0-based); the ones before it are done. */
  activeIndex: number;
  /** Which fact a stage rests on, by its name, for its hover text ("ATD 13.10.2026"). */
  factOf: Record<string, string>;
  /** What the bar is, for screen readers. */
  ariaLabel: string;
  /** The stages shown, in order (progressStagesFor); all six under their sea names when not given. */
  stages?: readonly ProgressStage[];
}

// Literal class names, so Tailwind keeps them: one column per stage on a wide screen.
const COLUMNS_FOR: Record<number, string> = { 4: "md:grid-cols-4", 5: "md:grid-cols-5", 6: "md:grid-cols-6" };

/** The stages as a bar of segments: the shipment's (ShipmentProgress) and a master job's. */
export function ProgressStages({ activeIndex, factOf, ariaLabel, stages = SEA_STAGES }: ProgressStagesProps) {
  const currentIndex = currentStageOf(stages, activeIndex);
  return (
    <ol
      aria-label={ariaLabel}
      className={`${CARD} list-none grid grid-cols-3 ${COLUMNS_FOR[stages.length] ?? "md:grid-cols-6"} gap-x-1 gap-y-3 px-5 pt-3 pb-3.5`}
    >
      {stages.map(({ index, label }) => {
        const done = index < activeIndex;
        const current = index === currentIndex;
        return (
          <li key={label} className="min-w-0 flex flex-col justify-end" aria-current={current ? "step" : undefined}>
            <div
              title={factOf[label] ? `${label}: ${factOf[label]}` : label}
              className={`mb-1.5 flex items-start justify-center gap-1 text-center text-[12px] leading-4 ${
                done ? "text-slate-700" : current ? "text-indigo-700 font-semibold" : "text-slate-500"
              }`}
            >
              {/* The current stage carries a dot; every name sits centred over its bar. */}
              {current && (
                <span aria-hidden className="relative flex h-4 w-2.5 shrink-0 items-center justify-center">
                  <span className="absolute size-2.5 rounded-full bg-indigo-100" />
                  <span className="relative size-1.5 rounded-full bg-indigo-600" />
                </span>
              )}
              <span className="min-w-0">
                {label}
                {/* The bar's colour says it on screen; a screen reader is told in words. */}
                <span className="sr-only">{done ? " (done)" : current ? " (in progress)" : ""}</span>
              </span>
            </div>
            {/* Every segment is full length: solid = done, light indigo = in progress, grey = not yet. Never a fraction. */}
            <div
              className={`h-1.5 w-full rounded-full ${
                done ? "bg-indigo-500" : current ? "bg-indigo-300" : "bg-slate-200"
              }`}
            />
          </li>
        );
      })}
    </ol>
  );
}
