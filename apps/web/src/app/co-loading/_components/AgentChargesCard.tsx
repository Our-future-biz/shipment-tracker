"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button, Radio } from "antd";
import { AppModal } from "@/components/AppModal";
import { CountChip, SectionCard } from "@/components/SectionCard";
import { useDecideAgentCharge, useServiceAgentCharges, type AgentCostToDecide } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth/AuthContext";
import { businessDayOf, businessToday } from "@/lib/date";
import { fmtMoney } from "@/lib/money";
import { useMessages } from "@/lib/toast";
import { HINT, LINK, REF } from "@/styles/ui";
import { acceptCostWords, againstCost, BOX_COST_KINDS, BOX_COST_LABEL, boxCostWords, canAdd, chargePlace, goesToKind, goesToWords, type BoxCostKind } from "../_lib/agentMoney";
import { waitsWords } from "../_lib/agentQueue";
import { counted } from "../_lib/requestList";
import { canManageServices } from "../_lib/services";
import { AnswerSeveralModal, type ToAnswer } from "./AnswerSeveralModal";
import { RefreshFailed } from "./ReadFailed";
import { RefuseModal, type ToRefuse } from "./RefuseModal";
import { REQUEST_LIST, RequestTick, RequestTools, useRequestList } from "./RequestTools";

type How = "add" | "replace";
const CHARGES = ["charge", "charges"] as const;

// What the handling agent charges us and waits for a manager's answer, and the shipments whose agreed amounts are not on Costs Breakdown yet.
export function AgentChargesCard({ serviceId, sailingId }: { serviceId: string; /** Only what concerns this sailing. */ sailingId?: string }) {
  const { charges, notOnJob, isError, error, refreshFailed, refetch } = useServiceAgentCharges(serviceId);
  const { accept, acceptOne, refuseOne, refresh } = useDecideAgentCharge();
  const isManager = canManageServices(useAuth().user?.role);
  const message = useMessages();
  const [asked, setAsked] = useState<AgentCostToDecide | null>(null);
  const [refusing, setRefusing] = useState<ToRefuse[] | null>(null);
  const [several, setSeveral] = useState<(ToAnswer & { expected: string; invoiced: boolean })[] | null>(null);
  const [how, setHow] = useState<How | null>(null);
  // The box cost picked in place of the one the charge code names (Council Outlay 19, F1).
  const [picked, setPicked] = useState<BoxCostKind | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    setProblem(null);
    setHow(null);
    setPicked(null);
  }, [asked]);
  const here = sailingId ? charges.filter((c) => c.sailing.id === sailingId) : charges;
  const list = useRequestList(here, (c) => [chargePlace(c), c.shipper, c.what, c.sailing.name, c.askedByName, String(c.amount), c.currency]);
  const missing = sailingId ? [] : notOnJob;
  const afterInvoicing = several?.filter((c) => c.invoiced).length ?? 0;
  const today = businessToday();
  const busy = accept.isPending;

  if (isError)
    return (
      <p className="m-0 text-[13px] text-red-600" role="alert">
        The agent&apos;s charges could not be read - {apiErrorMessage(error)}.{" "}
        <Button size="small" onClick={() => void refetch()}>
          Try again
        </Button>
      </p>
    );
  if (here.length === 0 && missing.length === 0 && !asked && !refusing && !several) return refreshFailed ? <RefreshFailed boxed what="agent's charges" onRetry={refetch} /> : null;

  // A container's charge as it stands against the cost it goes into: the picked one, else its charge code's.
  const kind = asked ? goesToKind(asked, picked) : null;
  const forBox = asked && !asked.shipmentId ? againstCost(asked, kind) : asked;
  const stands = forBox && boxCostWords(forBox);
  const words = (c: AgentCostToDecide): ToAnswer => ({ id: c.id, words: [chargePlace(c), c.what, fmtMoney(c.amount, c.currency, true)].join(" · "), waits: waitsWords(businessDayOf(c.askedAt), today).text });
  const toRefuse = (c: AgentCostToDecide): ToRefuse => ({ ...words(c), refuse: (reason) => refuseOne({ id: c.id, expected: c.updatedAt, reason }) });
  // One for the box is answered on its own: what happens to the box cost already there may have to be said.
  const forShipments = list.ticked.filter((c) => c.shipmentId);
  const send = async () => {
    if (!asked) return;
    if (!asked.shipmentId && !kind) return setProblem("Pick the box cost it goes into, or refuse it and enter it on the Master Job.");
    if (stands && !how) return setProblem("Say whether it is added to the box cost or put in its place.");
    try {
      // The cost is sent only when it is not the one the charge code names: an older API knows no `kind`.
      await accept.mutateAsync({ id: asked.id, expected: asked.updatedAt, ...(asked.shipmentId ? (asked.invoiced ? { afterInvoicing: true } : {}) : { how: how ?? "add", ...(picked ? { kind: picked } : {}) }) });
      message.success(asked.invoiced ? "Agreed: the agent is asked for its invoice" : "The charge is accepted");
      setAsked(null);
    } catch (err) {
      setProblem(apiErrorMessage(err));
    }
  };

  return (
    <SectionCard title="Money with the agent" bodyClassName="p-0" extra={here.length > 0 && <CountChip count={here.length} />}>
      {refreshFailed && <RefreshFailed what="agent's charges" onRetry={refetch} />}
      {isManager && (
        <RequestTools list={list} what="charges">
          <Button type="primary" disabled={forShipments.length === 0} title="Charges for a box are accepted one by one." onClick={() => setSeveral(forShipments.map((c) => ({ ...words(c), expected: c.updatedAt, invoiced: !!c.invoiced })))}>
            Accept {forShipments.length > 0 && forShipments.length}
          </Button>
          <Button disabled={list.ticked.length === 0} onClick={() => setRefusing(list.ticked.map(toRefuse))}>
            Refuse {list.ticked.length > 0 && list.ticked.length}
          </Button>
        </RequestTools>
      )}
      <ul className={REQUEST_LIST}>
        {missing.map((m) => (
          <li key={m.shipmentId} className="border-b border-slate-100 px-4 py-2.5 text-[13px] text-amber-700" role="status">
            The amounts agreed with the agent are not on Costs Breakdown of{" "}
            <Link href={`/shipments/${m.shipmentId}`} className={`${LINK} ${REF} font-semibold`}>
              {m.jobNumber || "(no number yet)"}
            </Link>{" "}
            yet. {m.failed ? "The last try failed: enter them there by hand if this stays." : "They are on their way."}
          </li>
        ))}
        {list.shown.map((c) => {
          const waits = waitsWords(businessDayOf(c.askedAt), today);
          return (
            <li key={c.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 border-b border-slate-100 px-4 py-2.5 text-[13px] text-slate-700">
              {isManager && <RequestTick list={list} row={c} label={`Tick the charge for ${chargePlace(c)}`} />}
              <span className="min-w-0 flex-1 basis-[240px] [overflow-wrap:anywhere]">
                {c.shipmentId ? (
                  <Link href={`/shipments/${c.shipmentId}`} className={`${LINK} ${REF} font-semibold`}>
                    {chargePlace(c)}
                  </Link>
                ) : (
                  <span className="font-semibold text-slate-900">{chargePlace(c)}</span>
                )}{" "}
                {c.shipper}
                <span className="block">{c.what}</span>
                {c.invoiced && <span className="block text-amber-700">The customer is invoiced already: agree it as a cost after invoicing, or refuse it.</span>}
                <span className="block text-[12px] text-slate-500">
                  {c.askedByName || "The agent"} charges us · waits <span className={waits.late ? "font-semibold text-red-600" : ""}>{waits.text}</span>
                  {c.shipmentId && !sailingId && c.sailing.name && ` · in ${c.sailing.name}`}
                </span>
              </span>
              {/* A charge for the box is a box cost: its amount is a manager's to read (Council Outlay 19, T3). */}
              {c.amountHidden ? <span className={HINT}>amount: managers only</span> : <span className="whitespace-nowrap font-semibold tabular-nums text-slate-900">{fmtMoney(c.amount, c.currency, true)}</span>}
              {isManager ? (
                <span className="flex gap-2">
                  <Button size="small" type="primary" aria-label={`${c.invoiced ? "Agree" : "Accept"} the charge for ${chargePlace(c)}`} onClick={() => setAsked(c)}>
                    {c.invoiced ? "Agree" : "Accept"}
                  </Button>
                  <Button size="small" aria-label={`Refuse the charge for ${chargePlace(c)}`} onClick={() => setRefusing([toRefuse(c)])}>
                    Refuse
                  </Button>
                </span>
              ) : (
                <span className={HINT}>A manager answers it.</span>
              )}
            </li>
          );
        })}
      </ul>
      <AppModal
        open={asked !== null}
        onClose={busy ? () => undefined : () => setAsked(null)}
        title={asked?.invoiced ? "Agreed, send your invoice?" : "Accept this charge?"}
        subtitle={asked ? `${chargePlace(asked)} · ${fmtMoney(asked.amount, asked.currency, true)}` : undefined}
        footer={
          <div className="flex justify-end gap-2">
            <Button onClick={() => setAsked(null)} disabled={busy}>
              Back
            </Button>
            <Button type="primary" loading={busy} onClick={() => void send()}>
              {asked?.invoiced ? "Agree" : "Accept"}
            </Button>
          </div>
        }
      >
        {asked && (
          <div className="flex flex-col gap-3 text-[13px] text-slate-700">
            <p className="m-0">{asked.what}</p>
            <p className="m-0">{acceptCostWords(forBox ?? asked)}</p>
            {!asked.shipmentId && asked.goesTo && (
              <>
                <p className={`m-0 ${asked.goesTo === "extra" ? "text-amber-700" : ""}`}>{goesToWords(asked)}</p>
                <Radio.Group
                  aria-label="The box cost it goes into"
                  className="!flex flex-wrap gap-x-4 gap-y-1"
                  value={kind}
                  onChange={(e) => {
                    setPicked(e.target.value === asked.goesTo ? null : (e.target.value as BoxCostKind));
                    setHow(null);
                    setProblem(null);
                  }}
                >
                  {BOX_COST_KINDS.map((k) => (
                    <Radio key={k} value={k}>
                      {BOX_COST_LABEL[k]}
                    </Radio>
                  ))}
                </Radio.Group>
              </>
            )}
                {stands && (
                  <>
                    <p className="m-0">{stands}</p>
                    <Radio.Group
                      aria-label="What happens to the box cost"
                      className="!flex flex-col gap-1.5"
                      value={how}
                      onChange={(e) => {
                        setHow(e.target.value as How);
                        setProblem(null);
                      }}
                    >
                      <Radio value="add" disabled={!canAdd(forBox ?? asked)}>
                        Add the charge to it{!canAdd(forBox ?? asked) && " (not possible: another currency)"}
                      </Radio>
                      <Radio value="replace">Put the charge in its place</Radio>
                    </Radio.Group>
                  </>
                )}
            {problem && (
              <p className="m-0 text-red-600" role="alert">
                {problem}
              </p>
            )}
          </div>
        )}
      </AppModal>
      <AnswerSeveralModal
        items={several}
        title={several?.length === 1 ? "Accept this charge?" : `Accept ${counted(several?.length ?? 0, CHARGES)}?`}
        subtitle={`Each becomes an estimated cost of its shipment.${afterInvoicing > 0 ? ` ${afterInvoicing} of them ${afterInvoicing === 1 ? "is for a shipment" : "are for shipments"} invoiced to the customer already: agreed as a cost after invoicing, and the agent is asked for its invoice.` : ""}`}
        verb="Accept"
        did="accepted"
        answer={async (c) => {
          await acceptOne({ id: c.id, expected: c.expected, ...(c.invoiced ? { afterInvoicing: true } : {}) });
          return "";
        }}
        refresh={refresh}
        onAllDone={(n) => message.success(n === 1 ? "The charge is accepted" : `${n} charges accepted`)}
        onClose={() => setSeveral(null)}
        leftHint="Look at them again."
      />
      <RefuseModal items={refusing} of="charge" what={CHARGES} refresh={refresh} onClose={() => setRefusing(null)} />
    </SectionCard>
  );
}
