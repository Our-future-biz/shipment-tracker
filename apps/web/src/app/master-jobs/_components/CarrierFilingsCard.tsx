"use client";

import { useState } from "react";
import { Button, Popconfirm, Spin } from "antd";
import { Badge } from "@/components/Badge";
import { SectionCard } from "@/components/SectionCard";
import { useMarkMasterJobFiling, useMasterJobFilings, type MasterJobFiling } from "@/hooks/useMasterJobFilings";
import type { MasterJobItem } from "@/hooks/useMasterJobs";
import { apiErrorMessage } from "@/lib/api";
import { freightKindOf } from "@/lib/freightKind";
import { useMessages } from "@/lib/toast";
import { BTN_BAR, EMPTY, EMPTY_STATE, HINT, TD, TH } from "@/styles/ui";
import { dueWords, filingState, leftWords, sentWords } from "../_lib/filings";
import { masterJobNamesOf } from "../_lib/masterJobWords";
import { CarrierPapersModal } from "./CarrierPapersModal";

/**
 * What is sent to the carrier once for the whole master job (Council Outlay 17, E1): each filing with its deadline and
 * whether somebody marked it as sent, and the papers to send. By air and by road there is nothing of the kind.
 */
export function CarrierFilingsCard({ masterJob }: { masterJob: MasterJobItem }) {
  const names = masterJobNamesOf(masterJob);
  const kind = freightKindOf(names.tradeDirection, names.freightMode);
  return kind === "sea" || kind === "rail" ? <Filings masterJobId={masterJob.id} byRail={kind === "rail"} /> : null;
}

function Filings({ masterJobId, byRail }: { masterJobId: string; byRail: boolean }) {
  const { data, isPending, isError, error, refetch } = useMasterJobFilings(masterJobId);
  const mark = useMarkMasterJobFiling(masterJobId);
  const message = useMessages();
  const [writing, setWriting] = useState(false);

  // Each says how it went, also when the next one is marked before it is answered.
  const [saving, setSaving] = useState<readonly MasterJobFiling["filing"][]>([]);
  const save = async (f: MasterJobFiling, markId?: string) => {
    setSaving((was) => [...was, f.filing]);
    try {
      await mark.mutateAsync({ filing: f.filing, markId });
      message.success(markId ? `${f.name}: the mark is taken back` : `${f.name} marked as sent`);
    } catch (err) {
      message.error(apiErrorMessage(err));
    } finally {
      setSaving((was) => was.filter((filing) => filing !== f.filing));
    }
  };
  const vgm = data?.warehouseVgm;

  return (
    <SectionCard
      title="Carrier filings"
      extra={
        <button type="button" onClick={() => setWriting(true)} className={BTN_BAR} title={byRail ? "The shipping instruction and the cargo manifest" : "The shipping instruction, the VGM list and the cargo manifest"}>
          For the carrier
        </button>
      }
      bodyClassName="p-0"
    >
      {isPending ? (
        <div className="flex justify-center py-4">
          <Spin />
        </div>
      ) : !data ? (
        <p className="m-0 p-4 text-[13px] text-slate-700" role="alert">
          The filings could not be read - {apiErrorMessage(error)}.{" "}
          <Button size="small" onClick={() => void refetch()}>
            Retry
          </Button>
        </p>
      ) : data.filings.length === 0 ? (
        <p className={`m-0 ${EMPTY_STATE}`}>No filing is due: none has a deadline in MBL Details.</p>
      ) : (
        <>
          {isError && <p className="m-0 px-4 pt-3 text-[13px] text-amber-700" role="alert">These could not be read again: {apiErrorMessage(error)}</p>}
          <div className="relative overflow-x-auto px-4 pt-3 pb-3">
            <table className="w-full min-w-[820px] table-fixed border-separate border-spacing-0">
              <thead>
                <tr>
                  <th scope="col" className={`${TH} w-[90px]`}>Filing</th>
                  <th scope="col" className={`${TH} w-[250px]`}>Deadline</th>
                  <th scope="col" className={`${TH} w-[150px]`}>Time left</th>
                  <th scope="col" className={TH}>Status</th>
                  <th scope="col" className={`${TH} w-[160px]`}><span className="sr-only">Mark</span></th>
                </tr>
              </thead>
              <tbody className="[&>tr:last-child>td]:border-b-0">
                {data.filings.map((f) => {
                  const state = filingState(f);
                  const mayMark = f.state === "open" || f.state === "again" || f.state === "left" || f.state === "not_needed";
                  return (
                    <tr key={f.filing} className="align-top">
                      <td className={`${TD} font-medium text-slate-900`}>{f.name}</td>
                      <td className={`${TD} tabular-nums`}>{dueWords(f)}</td>
                      <td className={TD}>
                        {leftWords(f) ? <span className={f.due === "missed" || f.due === "urgent" ? "font-medium text-red-700" : f.due === "attention" ? "text-amber-700" : ""}>{leftWords(f)}</span> : <span className={EMPTY}>—</span>}
                      </td>
                      <td className={`${TD} break-words`}>
                        <Badge tone={state.tone}>{state.text}</Badge>
                        {f.sent && <span className={`${HINT} ml-2`}>{sentWords(f)}</span>}
                        {f.why && <span className="block text-[12px] text-amber-700">{f.why}</span>}
                        {f.filing === "vgmClosing" && vgm && f.state !== "sent" && (
                          <span className={`${HINT} block`}>
                            The Warehouse has sent the VGM of {vgm.sent} of {vgm.of} {vgm.of === 1 ? "container" : "containers"}
                          </span>
                        )}
                      </td>
                      <td className={`${TD} text-right`}>
                        <span className="inline-flex flex-wrap justify-end gap-1">
                          {mayMark && (
                            <Button size="small" type={f.state === "open" || f.state === "again" ? "primary" : "default"} disabled={!!data.refusal} loading={saving.includes(f.filing)} onClick={() => save(f)}>
                              Mark as sent
                            </Button>
                          )}
                          {f.sent && (
                            <Popconfirm title={`${f.name} was not sent?`} description="The ticks it made on the shipments' checklists are taken back too." okText="Take back" cancelText="Keep" onConfirm={() => save(f, f.sent!.id)}>
                              <Button size="small" type="text" disabled={!!data.refusal || saving.length > 0}>
                                Take back
                              </Button>
                            </Popconfirm>
                          )}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className={`${HINT} m-0 border-t border-slate-100 px-4 py-2.5`}>
            {data.refusal || "The app sends nothing to the carrier. A mark keeps that you sent it: it ticks the shipments' checklists and quiets their deadline alerts."}
          </p>
        </>
      )}
      {writing && <CarrierPapersModal masterJobId={masterJobId} byRail={byRail} onClose={() => setWriting(false)} />}
    </SectionCard>
  );
}
