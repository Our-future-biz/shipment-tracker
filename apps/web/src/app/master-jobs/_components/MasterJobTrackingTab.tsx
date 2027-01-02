"use client";

import Link from "next/link";
import { useState } from "react";
import { Alert, Button, Spin } from "antd";
import { Pill } from "@/components/Pill";
import { CountChip, SectionCard } from "@/components/SectionCard";
import { useAddMasterJobDetention, useUpdateMasterJobDetention, useMasterJobBoxes, useMasterJobCostLines, type MasterJobTrackedBox, type MasterJobWarehouseBox } from "@/hooks/useMasterJobBoxes";
import type { MasterJobItem } from "@/hooks/useMasterJobs";
import { apiErrorMessage } from "@/lib/api";
import { formatDate } from "@/lib/date";
import { DETENTION_CODE, clockStatus, detentionDaysBehind, detentionLineOf, freeTimeWords } from "@/lib/freeTime";
import { BTN_BAR, CARD, EMPTY, EMPTY_STATE, HINT, LINK, REF, TD, TH } from "@/styles/ui";
import { differsWords, vgmWords, warehouseWarnings, warehouseWords } from "../_lib/trackedBox";
import { BoxFreeTimeModal } from "./BoxFreeTimeModal";
import { BoxMilestoneModal } from "./BoxMilestoneModal";
import { CarrierFilingsCard } from "./CarrierFilingsCard";
import { CustomersToTellCard } from "./CustomersToTellCard";

const WARNING = "text-[12px] text-amber-700";
const TEXT_BUTTON = `${LINK} cursor-pointer border-0 bg-transparent p-0 text-left`;

interface MasterJobTrackingTabProps {
  masterJob: MasterJobItem;
  onOpen: (tab: "containers" | "costs") => void;
  /** Whether the page has Container Details: not for an air master job with no container. */
  hasContainerTab: boolean;
}

/** The filings before it leaves, the containers' events, and the customers to tell about them. */
export function MasterJobTrackingTab({ masterJob, onOpen, hasContainerTab }: MasterJobTrackingTabProps) {
  return (
    <div className="space-y-3">
      <CarrierFilingsCard masterJob={masterJob} />
      <TrackedBoxes masterJob={masterJob} onOpen={onOpen} hasContainerTab={hasContainerTab} />
      <CustomersToTellCard masterJobId={masterJob.id} />
    </div>
  );
}

/**
 * What happened to each container, its free time at the carrier and what the warehouse knows of it (Council Outlay 17,
 * B1-B3): recorded once here and written on every shipment in the container.
 */
function TrackedBoxes({ masterJob, onOpen, hasContainerTab }: MasterJobTrackingTabProps) {
  const { data, isPending, isError, error, refetch } = useMasterJobBoxes(masterJob.id);
  const [recording, setRecording] = useState<{ containerNumber: string; kind: string } | null>(null);
  const [timing, setTiming] = useState<string | null>(null);

  if (isPending) {
    return (
      <div className={`${CARD} flex justify-center py-10`}>
        <Spin />
      </div>
    );
  }
  if (!data) {
    return (
      <div className={`${CARD} px-4 py-8 text-center ${HINT}`}>
        Could not load the containers - {apiErrorMessage(error)}.{" "}
        <Button size="small" onClick={() => void refetch()}>
          Retry
        </Button>
      </div>
    );
  }

  const { boxes, otherWarehouseBoxes, refusal } = data;
  const milestones = boxes[0]?.milestones ?? [];
  return (
    <div className="space-y-3">
      {isError && <Alert type="warning" showIcon message={`These could not be read again: ${apiErrorMessage(error)}`} />}
      <SectionCard title="Containers" extra={<CountChip count={boxes.length} />} bodyClassName="p-0">
        {boxes.length === 0 ? (
          <p className={`m-0 ${EMPTY_STATE}`}>
            {hasContainerTab ? (
              <>
                No containers yet.{" "}
                <button type="button" onClick={() => onOpen("containers")} className={TEXT_BUTTON}>
                  Open Container Details
                </button>
              </>
            ) : (
              "No containers: air cargo travels in none."
            )}
          </p>
        ) : (
          <>
            <div className="relative p-4 overflow-x-auto">
              <table className={`w-full table-fixed border-separate border-spacing-0 ${data.import ? "min-w-[1120px]" : "min-w-[560px]"}`}>
                <thead>
                  <tr>
                    <th scope="col" className={`${TH} w-[170px]`}>Container</th>
                    {milestones.map((m) => (
                      <th key={m.kind} scope="col" className={`${TH} w-[130px]`}>{m.label}</th>
                    ))}
                    {data.import && (
                      <>
                        <th scope="col" className={`${TH} w-[160px]`}>Free time</th>
                        <th scope="col" className={`${TH} w-[150px]`}>Status</th>
                      </>
                    )}
                    <th scope="col" className={TH}>Warehouse</th>
                  </tr>
                </thead>
                <tbody className="[&>tr:last-child>td]:border-b-0">
                  {boxes.map((box) => (
                    <tr key={box.containerNumber} className="hover:bg-slate-50 transition-colors align-top">
                      <td className={TD}>
                        <span className={`${REF} text-[13px] font-medium text-slate-900 whitespace-nowrap`}>{box.containerNumber}</span>
                        <span className={`${HINT} block`} title={box.shipments.map((s) => s.jobNumber).join(", ")}>
                          {[box.type, box.shipments.length === 0 ? "no shipment" : box.shipments.length === 1 ? box.shipments[0]!.jobNumber : `${box.shipments.length} shipments`].filter(Boolean).join(" · ")}
                        </span>
                      </td>
                      {box.milestones.map((m) => (
                        <td key={m.kind} className={TD}>
                          {!box.mayRecord ? (
                            <span className={m.day ? "tabular-nums" : EMPTY} title={m.by && `Recorded by ${m.by}`}>{m.day ? formatDate(m.day) : "—"}</span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setRecording({ containerNumber: box.containerNumber, kind: m.kind })}
                              className={`${TEXT_BUTTON} tabular-nums`}
                              title={m.day ? [m.by && `Recorded by ${m.by}`, "Correct it or take it back"].filter(Boolean).join(". ") : `Record ${m.label}`}
                              aria-label={`${box.containerNumber}: ${m.label} ${m.day ? formatDate(m.day) : "not recorded"}`}
                            >
                              {m.day ? formatDate(m.day) : "Record"}
                            </button>
                          )}
                          {m.differs.length > 0 && <span className={`${WARNING} block break-words`}>{differsWords(m)}</span>}
                        </td>
                      ))}
                      {data.import && (
                        <>
                          <td className={TD}>
                            {!box.mayRecord ? (
                              <span className={freeTimeText(box) ? "" : EMPTY}>{freeTimeText(box) || "—"}</span>
                            ) : (
                              <button type="button" onClick={() => setTiming(box.containerNumber)} className={TEXT_BUTTON} aria-label={`${box.containerNumber}: free time ${freeTimeText(box) || "not set"}`}>
                                {freeTimeText(box) || "Set"}
                              </button>
                            )}
                            {box.freeTimeDiffers.length > 0 && <span className={`${WARNING} block break-words`}>Another on {box.freeTimeDiffers.join(", ")}</span>}
                          </td>
                          <ClockCell masterJobId={masterJob.id} box={box} boxes={boxes.length} onOpenCosts={() => onOpen("costs")} />
                        </>
                      )}
                      <td className={TD}>{box.warehouse ? <AtWarehouse box={box.warehouse} /> : <span className={EMPTY}>—</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className={`${HINT} m-0 px-4 pb-4`}>{refusal || (data.import ? "Recorded once here, on every shipment in the container." : "Milestones and free time are kept for the containers of an import by sea or rail.")}</p>
          </>
        )}
      </SectionCard>
      {!data.warehouseRead && <Alert type="warning" showIcon message="The Warehouse could not be asked: where the containers stand there is not shown." />}
      {otherWarehouseBoxes.length > 0 && (
        <SectionCard title="In the warehouse under another number" extra={<CountChip count={otherWarehouseBoxes.length} />}>
          <ul className="m-0 list-none space-y-2 p-0">
            {otherWarehouseBoxes.map((w) => (
              <li key={w.id} className="flex flex-wrap items-baseline gap-x-3 text-[13px]">
                <span className={`${REF} font-medium text-slate-900`}>{w.number || "No number"}</span>
                <AtWarehouse box={w} />
              </li>
            ))}
          </ul>
        </SectionCard>
      )}
      {recording && <BoxMilestoneModal masterJob={masterJob} {...recording} boxes={boxes} onClose={() => setRecording(null)} />}
      {timing && <BoxFreeTimeModal masterJobId={masterJob.id} containerNumber={timing} boxes={boxes} onClose={() => setTiming(null)} />}
    </div>
  );
}

const freeTimeText = ({ freeTime, clock }: MasterJobTrackedBox): string => freeTimeWords({ ...freeTime, ...clock });

/** The clock in a colour with its last day; once the carrier charges, the way to the cost line: added once for the container, and brought up to date as the days go on, by who may record on it. */
function ClockCell({ masterJobId, box, boxes, onOpenCosts }: { masterJobId: string; box: MasterJobTrackedBox; boxes: number; onOpenCosts: () => void }) {
  const { clock } = box;
  const over = clock.chargeableDays > 0;
  const { data: costs, isError } = useMasterJobCostLines(masterJobId, over);
  const addDetention = useAddMasterJobDetention(masterJobId);
  const status = clockStatus({ ...clock, freeTimeFrom: box.freeTime.freeTimeFrom });
  const updateDetention = useUpdateMasterJobDetention(masterJobId);
  const line = costs && detentionLineOf(costs.lines, box.containerNumber, boxes, DETENTION_CODE);
  const behind = line ? detentionDaysBehind(line, clock.chargeableDays) : null;
  const why = costs ? "" : isError ? "Could not load the costs: try again later" : "Loading the costs…";
  return (
    <td className={TD}>
      {status.tone ? <Pill tone={status.tone}>{status.text}</Pill> : <span className={HINT}>{status.text}</span>}
      {clock.lastFreeDay && <span className={`${HINT} block tabular-nums`}>Last free day {formatDate(clock.lastFreeDay)}</span>}
      {over &&
        (line ? (
          <>
            <button type="button" onClick={onOpenCosts} className={`${TEXT_BUTTON} text-[12px]`}>
              {behind === null ? "On Costs" : `On Costs: ${behind === 1 ? "1 day" : `${behind} days`}, now ${clock.chargeableDays}`}
            </button>
            {behind !== null && box.mayRecord && (
              <button
                type="button"
                disabled={updateDetention.isPending}
                onClick={() => updateDetention.mutate({ line, box })}
                className={`${BTN_BAR} mt-1`}
                title="Puts the days there are now on the cost line. Process the split again after it"
              >
                Update the days
              </button>
            )}
          </>
        ) : !box.mayRecord ? null : (
          <button
            type="button"
            disabled={!!why || addDetention.isPending}
            onClick={() => addDetention.mutate(box, { onSuccess: onOpenCosts })}
            className={`${BTN_BAR} mt-1`}
            title={why || "Adds a line to the master job's costs with the days and no price: you fill in the rest and process the split"}
          >
            Add a cost line
          </button>
        ))}
    </td>
  );
}

function AtWarehouse({ box }: { box: MasterJobWarehouseBox }) {
  const vgm = vgmWords(box);
  return (
    <span className="block min-w-0">
      <Link href={`/warehouse/containers/${box.id}`} className={LINK} title="Open the warehouse container">
        {warehouseWords(box)}
      </Link>
      {vgm && <span className={`${HINT} block`}>{vgm}</span>}
      {warehouseWarnings(box).map((w) => (
        <span key={w.text} className={`block text-[12px] ${w.tone === "red" ? "text-red-700" : "text-amber-700"}`}>{w.text}</span>
      ))}
    </span>
  );
}
