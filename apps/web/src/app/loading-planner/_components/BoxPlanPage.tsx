"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { Spin } from "antd";
import { FilePdfOutlined } from "@ant-design/icons";
import { BackLink } from "@/components/BackLink";
import { LoadFailed } from "@/components/LoadFailed";
import { Pill } from "@/components/Pill";
import { SectionCard } from "@/components/SectionCard";
import { linkedJobOf } from "@/hooks/useLoadingPlanJob";
import { useContainerLoadingPlan } from "@/hooks/useWarehouseRecords";
import { apiErrorMessage, isNotFound } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { useAuth } from "@/lib/auth/AuthContext";
import { businessToday, formatDate, formatDateTime } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import { isWarehouseHand, WAREHOUSE_HAND_HOME } from "@/lib/warehouseHand";
import { BTN_PRIMARY, CARD, HINT, PAGE_SUBTITLE, PAGE_TITLE, TD, TH } from "@/styles/ui";
import { cargoLinesOf, limitProblem, lineNumbers, unplannedCount } from "../_lib/cargoForm";
import { boxCargoDiffers, colourIndexes, shipmentsOf } from "../_lib/cargoTools";
import { CONTAINERS } from "../_lib/containers";
import { dgWarning } from "../_lib/dangerous";
import type { CargoLine } from "../_lib/gauge";
import { lineColour } from "../_lib/loadStats";
import { planLoad } from "../_lib/plan";
import { pdfJobName, planDraftOf, rememberedUnit } from "../_lib/plannerScreen";
import { formatKg, formatSize, type DimUnit } from "../_lib/units";
import { ResultPanel } from "./ResultPanel";

// The loading plan of a box where it is stuffed (Council Outlay 19, W7): the plan saved last for the sailing the container's
// houses are booked on, with its stuffing sheet, to read only. The one page of the planner a floor account may open.
export function BoxPlanPage() {
  const { containerId } = useParams<{ containerId: string }>();
  const { user } = useAuth();
  const { found, isLoading, error, refetch } = useContainerLoadingPlan(containerId);
  const back = isWarehouseHand(user) ? `${WAREHOUSE_HAND_HOME}/container/${containerId}` : `/warehouse/containers/${containerId}`;
  return (
    <div className="bg-slate-50 min-h-full px-4 py-6 sm:px-8">
      <div className="mx-auto flex max-w-[1600px] flex-col gap-4">
        <BackLink href={back}>{found ? `Container ${found.number}` : "Container"}</BackLink>
        {found?.box ? (
          <BoxPlan key={`${found.box.plan.id}-${found.box.plan.updatedAt}`} container={found} box={found.box} />
        ) : isLoading ? (
          <div className="flex justify-center p-20">
            <Spin size="large" />
          </div>
        ) : error && !isNotFound(error) ? (
          <div className={`${CARD} px-5 py-8 text-center`}>
            <LoadFailed what="the loading plan" error={apiErrorMessage(error)} onRetry={() => void refetch()} />
          </div>
        ) : (
          <p className={`${CARD} m-0 px-5 py-8 text-center text-[13px] text-slate-700`} role="status">
            {!found ? "This container was not found." : found.severalSailings ? "The cargo of this container is booked on different sailings, and no one of them has most of it: ask the office which sailing this box goes with." : found.onSailing ? "Nobody has made a loading plan for this box yet. The office makes one on the sailing's Box utilization tab, with Plan this box." : "No cargo of this container is booked on a Co-Loading sailing, so there is no loading plan for it."}
          </p>
        )}
      </div>
    </div>
  );
}

/** What the gang must know of a cargo line: whose it is, whether anything may stand on it, its dangerous goods and its lashing. */
const cargoNotes = (line: CargoLine): string =>
  [line.group !== line.name && line.group, !line.stackable && "not stackable", (line.dg || line.un) && ["dangerous", line.un && `UN ${line.un.replace(/^UN\s*/i, "")}`, line.dgClass && `class ${line.dgClass}`].filter(Boolean).join(" "), line.lashing && `lashing: ${line.lashing}`].filter(Boolean).join(" · ");

function BoxPlan({ container, box }: { container: interfaces.ContainerLoadingPlan; box: interfaces.SailingBoxPlan }) {
  const { plan: saved, settings: rules } = box;
  const { user, company } = useAuth();
  const message = useMessages();
  const [unit, setUnit] = useState<DimUnit>("mm");
  // Read after the first paint: the server-rendered page cannot know it.
  useEffect(() => setUnit(rememberedUnit()), []);
  const draft = useMemo(() => planDraftOf(saved), [saved]);
  const cargo = useMemo(() => cargoLinesOf(draft.lines), [draft]);
  const tooMuch = useMemo(() => limitProblem(cargo), [cargo]);
  const plan = useMemo(() => (tooMuch ? { loads: [], notLoaded: [] } : planLoad(cargo, draft.nominated ?? undefined, rules)), [cargo, tooMuch, draft, rules]);
  const unplanned = unplannedCount(draft.lines);
  const numbers = useMemo(() => lineNumbers(draft.lines), [draft]);
  const numberOf = (lineId: string) => numbers.get(lineId) ?? 0;
  const colours = useMemo(() => colourIndexes(draft.lines, shipmentsOf(draft.lines).length > 0), [draft]);
  const colourOf = (lineId: string) => lineColour(colours.get(lineId) ?? 0);
  // Cargo linked, changed or taken off since the plan was saved: the floor must not stuff by an old plan unawares.
  const job = useMemo(() => linkedJobOf(saved), [saved]);
  const differs = job !== null && boxCargoDiffers(draft.lines, job.lines);
  const [printing, setPrinting] = useState(false);
  const makePdf = async () => {
    setPrinting(true);
    try {
      const { downloadPlanPdf } = await import("../_lib/planPdf");
      await downloadPlanPdf({
        name: draft.name,
        job: pdfJobName(draft.name, draft.link),
        company: company?.name ?? "",
        madeBy: user?.displayName || user?.email || "",
        lines: cargo,
        numberOf,
        colourIndexOf: (lineId) => colours.get(lineId) ?? 0,
        plan,
        rules,
        with45: draft.nominated?.some((id) => CONTAINERS.some((c) => c.id === id && c.group === "standard" && c.onRequest)) ?? false,
        nominated: draft.nominated ? CONTAINERS.filter((c) => draft.nominated!.includes(c.id)).map((c) => c.name) : null,
        unit,
        unplanned,
        note: draft.note.trim(),
        saved: true,
        printedOn: formatDate(businessToday()),
      });
    } catch {
      message.error("The PDF could not be made.");
    } finally {
      setPrinting(false);
    }
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className={`${PAGE_TITLE} min-w-0 [overflow-wrap:anywhere]`}>{saved.name}</h1>
        <Pill tone="slate">Read only</Pill>
        <span className="flex-1" />
        <button type="button" className={BTN_PRIMARY} onClick={() => void makePdf()} disabled={printing || cargo.length === 0 || tooMuch !== null}>
          <FilePdfOutlined />
          {printing ? "Making the PDF…" : "Stuffing sheet (PDF)"}
        </button>
      </div>
      <p className={`${PAGE_SUBTITLE} m-0 -mt-2`}>
        Sailing {saved.linkRef || "with no name"} · container {container.number}
        {container.equipment ? ` (${container.equipment})` : ""} · last saved {formatDateTime(saved.updatedAt)} by {saved.updatedBy}
      </p>
      {plan.loads.length > 1 && (
        <p className={`${HINT} m-0`}>The plan is for all {plan.loads.length} containers of the sailing together: find the one with this container&apos;s cargo.</p>
      )}
      {differs && (
        <p className="m-0 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] text-amber-800" role="alert">
          The cargo of this sailing has changed since the plan was saved. Ask the office before you stuff the box by it.
        </p>
      )}
      {draft.note.trim() && (
        <SectionCard title="Note for the stuffing gang">
          <p className="m-0 whitespace-pre-wrap text-[13px] text-slate-900 [overflow-wrap:anywhere]">{draft.note}</p>
        </SectionCard>
      )}
      <SectionCard title="Cargo" bodyClassName="p-0">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse">
            <thead>
              <tr>
                <th className={`${TH} !pl-4`}>No.</th>
                <th className={TH}>Cargo</th>
                <th className={`${TH} !text-right`}>Colli</th>
                <th className={`${TH} !text-right`}>Size of one</th>
                <th className={`${TH} !pr-4 !text-right`}>Weight of one</th>
              </tr>
            </thead>
            <tbody>
              {cargo.map((line) => (
                <tr key={line.id}>
                  <td className={`${TD} !pl-4`}>
                    <span className="inline-flex items-center gap-1.5 tabular-nums">
                      <span className={`h-3 w-3 shrink-0 rounded-sm border border-slate-700 ${colourOf(line.id).dot}`} aria-hidden />
                      {numberOf(line.id)}
                    </span>
                  </td>
                  <td className={`${TD} [overflow-wrap:anywhere]`}>
                    {line.name || "—"}
                    {cargoNotes(line) && <span className="block text-[11px] text-slate-500">{cargoNotes(line)}</span>}
                  </td>
                  <td className={`${TD} text-right tabular-nums`}>{line.colli.toLocaleString("en-US")}</td>
                  <td className={`${TD} whitespace-nowrap text-right tabular-nums`}>{formatSize(line.lengthMm, line.widthMm, line.heightMm, unit)}</td>
                  <td className={`${TD} !pr-4 whitespace-nowrap text-right tabular-nums`}>{formatKg(line.weightKg)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SectionCard>
      <ResultPanel plan={plan} unit={unit} colourOf={colourOf} numberOf={numberOf} unplanned={unplanned} tooMuch={tooMuch} nothingNominated={false} planName={saved.name} dgWarningOf={(load) => dgWarning(load, (lineId) => cargo.find((line) => line.id === lineId))} />
      <p className={`${HINT} m-0`}>Worked out from the plan as it was saved. Only the office changes it, in the Loading Planner.</p>
    </>
  );
}
