"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button, Input, Radio } from "antd";
import { AppModal } from "@/components/AppModal";
import { CountChip, SectionCard } from "@/components/SectionCard";
import { useDecideAgentCharge, useServiceAgentCharges, type AgentCostToDecide } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth/AuthContext";
import { businessDayOf, businessToday } from "@/lib/date";
import { fmtMoney } from "@/lib/money";
import { useMessages } from "@/lib/toast";
import { HINT, LINK, REF } from "@/styles/ui";
import { acceptCostWords, boxCostWords, canAdd, chargePlace } from "../_lib/agentMoney";
import { waitsWords } from "../_lib/agentQueue";
import { canManageServices } from "../_lib/services";
import { RefreshFailed } from "./ReadFailed";

type How = "add" | "replace";

// What the handling agent charges us and waits for a manager's answer, and the shipments whose agreed amounts are not on Costs Breakdown yet.
export function AgentChargesCard({ serviceId, sailingId }: { serviceId: string; /** Only what concerns this sailing. */ sailingId?: string }) {
  const { charges, notOnJob, isError, error, refreshFailed, refetch } = useServiceAgentCharges(serviceId);
  const { accept, refuse } = useDecideAgentCharge();
  const isManager = canManageServices(useAuth().user?.role);
  const message = useMessages();
  const [asked, setAsked] = useState<{ charge: AgentCostToDecide; yes: boolean } | null>(null);
  const [how, setHow] = useState<How | null>(null);
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    setReason("");
    setProblem(null);
    setHow(null);
  }, [asked]);
  const shown = sailingId ? charges.filter((c) => c.sailing.id === sailingId) : charges;
  const missing = sailingId ? [] : notOnJob;
  const today = businessToday();
  const busy = accept.isPending || refuse.isPending;

  if (isError)
    return (
      <p className="m-0 text-[13px] text-red-600" role="alert">
        The agent&apos;s charges could not be read - {apiErrorMessage(error)}.{" "}
        <Button size="small" onClick={() => void refetch()}>
          Try again
        </Button>
      </p>
    );
  if (shown.length === 0 && missing.length === 0 && !asked) return refreshFailed ? <RefreshFailed boxed what="agent's charges" onRetry={refetch} /> : null;

  const stands = asked && boxCostWords(asked.charge);
  const send = async () => {
    if (!asked) return;
    const { charge, yes } = asked;
    if (!yes && !reason.trim()) return setProblem("Say why it is refused: the agent sees it.");
    if (yes && stands && !how) return setProblem("Say whether it is added to the box cost or put in its place.");
    try {
      if (yes) await accept.mutateAsync({ id: charge.id, expected: charge.updatedAt, ...(charge.shipmentId ? {} : { how: how ?? "add" }) });
      else await refuse.mutateAsync({ id: charge.id, expected: charge.updatedAt, reason: reason.trim() });
      message.success(yes ? "Charge accepted" : "Charge refused");
      setAsked(null);
    } catch (err) {
      setProblem(apiErrorMessage(err));
    }
  };

  return (
    <SectionCard title="Money with the agent" bodyClassName="p-0" extra={shown.length > 0 && <CountChip count={shown.length} />}>
      {refreshFailed && <RefreshFailed what="agent's charges" onRetry={refetch} />}
      <ul className="m-0 list-none p-0">
        {missing.map((m) => (
          <li key={m.shipmentId} className="border-b border-slate-100 px-4 py-2.5 text-[13px] text-amber-700" role="status">
            The amounts agreed with the agent are not on Costs Breakdown of{" "}
            <Link href={`/shipments/${m.shipmentId}`} className={`${LINK} ${REF} font-semibold`}>
              {m.jobNumber || "(no number yet)"}
            </Link>{" "}
            yet. {m.failed ? "The last try failed: enter them there by hand if this stays." : "They are on their way."}
          </li>
        ))}
        {shown.map((c) => {
          const waits = waitsWords(businessDayOf(c.askedAt), today);
          return (
            <li key={c.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 border-b border-slate-100 px-4 py-2.5 text-[13px] text-slate-700">
              <span className="min-w-0 flex-1 basis-[260px] [overflow-wrap:anywhere]">
                {c.shipmentId ? (
                  <Link href={`/shipments/${c.shipmentId}`} className={`${LINK} ${REF} font-semibold`}>
                    {chargePlace(c)}
                  </Link>
                ) : (
                  <span className="font-semibold text-slate-900">{chargePlace(c)}</span>
                )}{" "}
                {c.shipper}
                <span className="block">{c.what}</span>
                <span className="block text-[12px] text-slate-500">
                  {c.askedByName || "The agent"} charges us · waits <span className={waits.late ? "font-semibold text-red-600" : ""}>{waits.text}</span>
                  {c.shipmentId && !sailingId && c.sailing.name && ` · in ${c.sailing.name}`}
                </span>
              </span>
              <span className="whitespace-nowrap font-semibold tabular-nums text-slate-900">{fmtMoney(c.amount, c.currency, true)}</span>
              {isManager ? (
                <span className="flex gap-2">
                  <Button size="small" type="primary" aria-label={`Accept the charge for ${chargePlace(c)}`} onClick={() => setAsked({ charge: c, yes: true })}>
                    Accept
                  </Button>
                  <Button size="small" aria-label={`Refuse the charge for ${chargePlace(c)}`} onClick={() => setAsked({ charge: c, yes: false })}>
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
        title={asked?.yes ? "Accept this charge?" : "Refuse this charge?"}
        subtitle={asked ? `${chargePlace(asked.charge)} · ${fmtMoney(asked.charge.amount, asked.charge.currency, true)}` : undefined}
        footer={
          <div className="flex justify-end gap-2">
            <Button onClick={() => setAsked(null)} disabled={busy}>
              Back
            </Button>
            <Button type="primary" danger={!asked?.yes} loading={busy} onClick={() => void send()}>
              {asked?.yes ? "Accept" : "Refuse"}
            </Button>
          </div>
        }
      >
        {asked && (
          <div className="flex flex-col gap-3 text-[13px] text-slate-700">
            <p className="m-0">{asked.charge.what}</p>
            {asked.yes ? (
              <>
                <p className="m-0">{acceptCostWords(asked.charge)}</p>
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
                      <Radio value="add" disabled={!canAdd(asked.charge)}>
                        Add the charge to it{!canAdd(asked.charge) && " (not possible: another currency)"}
                      </Radio>
                      <Radio value="replace">Put the charge in its place</Radio>
                    </Radio.Group>
                  </>
                )}
              </>
            ) : (
              <>
                <p className={`${HINT} m-0`}>The agent sees the reason.</p>
                <Input
                  aria-label="Why it is refused"
                  maxLength={300}
                  placeholder="Why it is refused"
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value);
                    setProblem(null);
                  }}
                />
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
    </SectionCard>
  );
}
