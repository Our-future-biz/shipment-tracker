"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, DatePicker, Input, Select, Spin, type InputRef } from "antd";
import { useFocusOnOpen } from "@/hooks/useFocusOnOpen";
import { CalendarOutlined, DeleteOutlined } from "@ant-design/icons";
import dayjs, { type Dayjs } from "dayjs";
import { AppModal } from "@/components/AppModal";
import { useAskWhileWriting } from "@/hooks/useAskWhileSaving";
import { useGiveContainerNumber, useMasterJobContainerPlan, useSaveContainerPlan, type MasterJobContainerPlan } from "@/hooks/useMasterJobContainerPlan";
import type { MasterJobItem, MasterJobShipmentItem } from "@/hooks/useMasterJobs";
import { useUnsavedGuard } from "@/hooks/useUnsavedGuard";
import { apiErrorMessage } from "@/lib/api";
import { CHECK_DIGIT_HINT, CONTAINER_NUMBER_EXAMPLE, CONTAINER_NUMBER_HINT, containerType, containerTypeOptions, numberInput } from "@/lib/cargo";
import { containerCheckDigitOk, containerNumberInput, isValidContainerNumber, normalizeContainerNumber } from "@/lib/container";
import { isCancelled } from "@/lib/enums";
import { useMessages } from "@/lib/toast";
import { EMPTY_STATE, HINT, LABEL_TEXT, TH } from "@/styles/ui";
import { PLAN_DAYS, bookedTypes, keptOwnWords, planChanged, planInput, planMoved, planRow, planRowHints, planRowProblem, planRowsOf, plansContainers, withNumbers, type PlanRow } from "../_lib/containerPlan";
import { MasterJobCard } from "./MasterJobFields";

/** On paper the arrows, crosses and calendar icons give their room to the words: a type or a shipment's number was cut (MJ32-6364). */
const ON_PAPER =
  "print:[&_.ant-select-arrow]:!hidden print:[&_.ant-select-selection-item-remove]:!hidden print:[&_.ant-picker-suffix]:!hidden print:[&_.ant-select-selector]:!px-0.5 print:[&_.ant-select-selection-item]:!px-0.5";

const TD = "px-1.5 py-1.5 align-top text-[13px] text-slate-700";
const HEAD = `${TH} !px-1.5`;

interface ContainerPlanCardProps {
  masterJob: MasterJobItem;
  shipments: readonly MasterJobShipmentItem[];
  /** How many containers it has with a number. */
  numbered: number;
}

/**
 * The containers of a master job before they have a number (Council Outlay 17, E5): for each the pick-up of the empty, the
 * loading day, tare, VGM and gate-in. One that gets its number goes to the containers above and keeps its days here.
 */
export function ContainerPlanCard(props: ContainerPlanCardProps) {
  const { data, error, isPending, refetch } = useMasterJobContainerPlan(props.masterJob.id);
  const asked = plansContainers(props.masterJob);
  if (data) return asked || data.rows.length > 0 ? <Plan {...props} plan={data} /> : null;
  if (!asked) return null;
  return (
    <MasterJobCard icon={<CalendarOutlined />} title="Container plan">
      {isPending ? (
        <div className="flex justify-center py-4">
          <Spin />
        </div>
      ) : (
        <p className="m-0 p-4 text-[13px] text-slate-700" role="alert">
          The container plan could not be read - {apiErrorMessage(error)}.{" "}
          <Button size="small" onClick={() => void refetch()}>
            Retry
          </Button>
        </p>
      )}
    </MasterJobCard>
  );
}

function Plan({ masterJob, shipments, numbered, plan }: ContainerPlanCardProps & { plan: MasterJobContainerPlan }) {
  const message = useMessages();
  const save = useSaveContainerPlan(masterJob.id);
  const linked = useMemo(() => new Set(shipments.map((s) => s.id)), [shipments]);
  // What is typed, and the plan it stands on (`base`, which a save is held to).
  const [edit, setEdit] = useState(() => ({ base: plan.rows, rows: planRowsOf(plan.rows) }));
  const editRef = useRef(edit);
  editRef.current = edit;
  const dirty = planChanged(edit.rows, edit.base, linked);
  // A fresh copy takes the place of rows nobody is typing in. Under typed ones it does too when only numbers were given
  // or a shipment left; what a colleague changed is said, and the save is refused until it was looked at.
  useEffect(() => {
    const { base, rows } = editRef.current;
    if (base === plan.rows || save.isPending) return;
    if (!planChanged(rows, base, linked)) setEdit({ base: plan.rows, rows: planRowsOf(plan.rows) });
    else if (!planMoved(base, plan.rows, linked)) setEdit({ base: plan.rows, rows: withNumbers(rows, plan.rows) });
  }, [plan.rows, linked, save.isPending]);
  const moved = dirty && !save.isPending && planMoved(edit.base, plan.rows, linked);
  useUnsavedGuard(dirty && !save.isPending, "master-job-container-plan");
  useAskWhileWriting(save.isPending, "master-job-container-plan");

  const [typeQuery, setTypeQuery] = useState("");
  const [numbering, setNumbering] = useState<PlanRow | null>(null);
  const locked = !!plan.refusal || save.isPending;
  const booked = numbered === 0 ? bookedTypes(masterJob.equipment) : [];
  const setRows = (next: (rows: PlanRow[]) => PlanRow[]) => setEdit((e) => ({ ...e, rows: next(e.rows) }));
  const change = (key: string, patch: Partial<PlanRow>) => setRows((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const discard = () => setEdit({ base: plan.rows, rows: planRowsOf(plan.rows) });
  const start = () =>
    save.mutate(
      { rows: planInput(edit.rows), expected: edit.base },
      {
        onSuccess: (now) => {
          setEdit({ base: now.rows, rows: planRowsOf(now.rows) });
          message.success("The container plan is saved");
        },
        onError: (err) => message.error(`The container plan was not saved: ${apiErrorMessage(err)}`),
      },
    );
  const shipmentOptions = shipments.map((s) => ({ value: s.id, label: isCancelled(s.status) ? `${s.jobNumber} (Cancelled)` : s.jobNumber }));

  return (
    <MasterJobCard
      icon={<CalendarOutlined />}
      title={`Container plan (${edit.rows.length})`}
      actions={
        <>
          {dirty && (
            <Button size="small" className="print:hidden" disabled={save.isPending} onClick={discard}>
              Discard
            </Button>
          )}
          <Button size="small" className="print:hidden" disabled={locked} onClick={() => setRows((rows) => [...rows, planRow(rows.at(-1)?.type)])}>
            Add container
          </Button>
          <Button size="small" type="primary" className="print:hidden" disabled={!dirty || moved || !!plan.refusal || edit.rows.some(planRowProblem)} loading={save.isPending} onClick={start}>
            Save plan
          </Button>
        </>
      }
    >
      {moved && <Alert className="!m-4" type="warning" showIcon message="Somebody else changed the container plan meanwhile. Discard yours to see it as it is now." />}
      {edit.rows.length === 0 ? (
        <div className={EMPTY_STATE}>
          <p className="m-0">Plan the containers before their numbers are known.</p>
          {booked.length > 0 && (
            <Button className="mt-3 !h-auto max-w-full !whitespace-normal" disabled={locked} onClick={() => setRows(() => booked.map(planRow))}>
              Add the booked ones ({masterJob.equipment})
            </Button>
          )}
        </div>
      ) : (
        // relative: the hidden "Remove" stays in here, and not out on the page, which it made three times as wide on a phone.
        // On paper the whole table has to fit: smaller, with narrower columns.
        <div className={`relative overflow-x-auto px-3 pt-2 pb-2 print:overflow-visible print:px-1 ${ON_PAPER}`}>
          <table className="w-full min-w-[1080px] table-fixed border-collapse print:min-w-0 print:[zoom:0.7]">
            <thead>
              <tr>
                <th scope="col" className={`${HEAD} w-[150px] print:w-[14%]`}>Container Number</th>
                <th scope="col" className={`${HEAD} w-[110px] print:w-[10%]`}>Type</th>
                <th scope="col" className={HEAD}>Shipments</th>
                {PLAN_DAYS.map(({ key, label }) => (
                  <th key={key} scope="col" className={`${HEAD} w-[132px] print:w-[13%]`}>{label}</th>
                ))}
                <th scope="col" className={`${HEAD} w-[92px] print:w-[9%]`}>Tare (kg)</th>
                <th scope="col" className={`${HEAD} w-[92px] print:w-[9%]`}>VGM (kg)</th>
                <th scope="col" className={`${HEAD} w-9 print:hidden`}><span className="sr-only">Remove</span></th>
              </tr>
            </thead>
            <tbody>
              {edit.rows.map((r, i) => {
                const name = r.containerNumber || `container ${i + 1}`;
                const problem = planRowProblem(r);
                const gone = !!r.containerNumber && plan.missing.includes(r.containerNumber);
                const hints = [...(gone ? [`${r.containerNumber} is not in the containers above any more`] : []), ...planRowHints(r, masterJob)];
                return (
                  <tr key={r.key} className="border-b border-slate-100 last:border-b-0">
                    <td className={TD}>
                      {r.containerNumber && <span className={`block leading-6 ${gone ? "text-amber-700" : "font-medium text-slate-900"}`}>{r.containerNumber}</span>}
                      {(!r.containerNumber || gone) && (
                        <Button size="small" className="print:hidden" disabled={locked || dirty} title={dirty ? "Save the plan first" : undefined} aria-label={`Give the number of ${name}`} onClick={() => setNumbering(r)}>
                          Give the number
                        </Button>
                      )}
                    </td>
                    <td className={TD}>
                      <Select
                        size="small"
                        className="w-full"
                        showSearch
                        filterOption={false}
                        onSearch={setTypeQuery}
                        onFocus={() => setTypeQuery("")}
                        popupMatchSelectWidth={180}
                        disabled={locked}
                        aria-label={`Type of ${name}`}
                        value={containerType(r.type) || undefined}
                        options={containerTypeOptions(typeQuery)}
                        onChange={(type: string) => change(r.key, { type })}
                      />
                    </td>
                    <td className={TD}>
                      <Select
                        size="small"
                        mode="multiple"
                        className="w-full"
                        disabled={locked}
                        placeholder={shipments.length ? "Pick shipments" : "Link shipments first"}
                        aria-label={`Shipments of ${name}`}
                        value={r.shipmentIds.filter((id) => linked.has(id))}
                        options={shipmentOptions}
                        optionFilterProp="label"
                        onChange={(shipmentIds: string[]) => change(r.key, { shipmentIds })}
                      />
                      {hints.map((h) => (
                        <span key={h} className="mt-1 block text-[12px] text-amber-700">{h}</span>
                      ))}
                      {problem && <span className="mt-1 block text-[12px] text-red-700">{problem}</span>}
                    </td>
                    {PLAN_DAYS.map(({ key, label }) => (
                      <td key={key} className={TD}>
                        <DatePicker
                          size="small"
                          className="w-full"
                          format="DD.MM.YYYY"
                          disabled={locked}
                          aria-label={`${label} of ${name}`}
                          value={r[key] ? dayjs(r[key]) : null}
                          onChange={(v: Dayjs | null) => change(r.key, { [key]: v?.format("YYYY-MM-DD") ?? null })}
                        />
                      </td>
                    ))}
                    {(["tare", "vgm"] as const).map((key) => (
                      <td key={key} className={TD}>
                        <Input
                          size="small"
                          inputMode="numeric"
                          className="text-right tabular-nums"
                          disabled={locked}
                          status={key === "vgm" && problem ? "error" : undefined}
                          aria-label={`${key === "tare" ? "Tare" : "VGM"} of ${name}`}
                          value={r[key]}
                          onChange={(e) => change(r.key, { [key]: numberInput(e.target.value, false, 5) })}
                        />
                      </td>
                    ))}
                    <td className={`${TD} print:hidden`}>
                      <Button size="small" type="text" danger icon={<DeleteOutlined />} disabled={locked} aria-label={`Take ${name} out of the plan`} title="Take out of the plan" onClick={() => setRows((rows) => rows.filter((x) => x.key !== r.key))} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className={`${HINT} m-0 border-t border-slate-100 px-4 py-2.5`}>
        {plan.refusal || "For planning only: no customer sees these days, and no alert comes from them. A container that gets its number goes to the containers above and to its shipments."}
      </p>
      {numbering && <NumberModal masterJobId={masterJob.id} row={numbering} onClose={() => setNumbering(null)} />}
    </MasterJobCard>
  );
}

function NumberModal({ masterJobId, row, onClose }: { masterJobId: string; row: PlanRow; onClose: () => void }) {
  const message = useMessages();
  const give = useGiveContainerNumber(masterJobId);
  const [typed, setTyped] = useState({ containerNumber: "", sealNumber: "" });
  const focus = useFocusOnOpen<InputRef>();
  const number = normalizeContainerNumber(typed.containerNumber);
  const valid = isValidContainerNumber(number);
  const start = () =>
    give.mutate(
      { rowId: row.id!, containerNumber: number, sealNumber: typed.sealNumber },
      {
        onSuccess: ({ notWritten }) => {
          if (notWritten.length > 0) message.warning(keptOwnWords(number, notWritten));
          else message.success(`${number} is in Container Details now`);
          onClose();
        },
      },
    );
  return (
    <AppModal
      open
      afterOpenChange={focus.afterOpenChange}
      onClose={onClose}
      closable={!give.isPending}
      title="Give the number"
      subtitle={[row.type || "No type yet", row.shipmentIds.length > 0 ? `${row.shipmentIds.length} ${row.shipmentIds.length === 1 ? "shipment" : "shipments"}` : "no shipment yet"].join(" · ")}
      footer={
        <div className="flex justify-end gap-2">
          <Button disabled={give.isPending} onClick={onClose}>Cancel</Button>
          <Button type="primary" disabled={!valid} loading={give.isPending} onClick={start}>
            Save
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        {give.isError && <Alert type="error" showIcon message={apiErrorMessage(give.error)} />}
        <label className="block">
          <span className={`${LABEL_TEXT} mb-1 block`}>Container Number</span>
          <Input ref={focus.ref} placeholder={CONTAINER_NUMBER_EXAMPLE} value={typed.containerNumber} onChange={(e) => setTyped((t) => ({ ...t, containerNumber: containerNumberInput(e.target.value, t.containerNumber) }))} onPressEnter={() => valid && !give.isPending && start()} />
          <span className={`mt-1 block text-[12px] ${valid && !containerCheckDigitOk(number) ? "text-amber-700" : "text-slate-500"}`}>{valid && !containerCheckDigitOk(number) ? CHECK_DIGIT_HINT : CONTAINER_NUMBER_HINT}</span>
        </label>
        <label className="block">
          <span className={`${LABEL_TEXT} mb-1 block`}>Seal Number</span>
          <Input maxLength={100} value={typed.sealNumber} onChange={(e) => setTyped((t) => ({ ...t, sealNumber: e.target.value }))} />
        </label>
        <p className={`${HINT} m-0`}>It becomes one of the master job&apos;s containers and goes on to its shipments.</p>
      </div>
    </AppModal>
  );
}
