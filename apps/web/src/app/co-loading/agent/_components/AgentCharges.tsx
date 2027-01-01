"use client";

import type { ReactNode } from "react";
import { Button } from "antd";
import { ConfirmModal } from "@/components/ConfirmModal";
import { Pill } from "@/components/Pill";
import { CountChip, SectionCard } from "@/components/SectionCard";
import { useAgentChargeActions, type AgentMoney } from "@/hooks/useCoLoadingServices";
import { useNarrowWindow } from "@/hooks/useNarrowWindow";
import { businessDayOf, formatDayWords } from "@/lib/date";
import { fmtMoney } from "@/lib/money";
import { HINT, REF } from "@/styles/ui";
import { CHARGE_STATUS, chargePlace, chargeStatusText } from "../../_lib/agentMoney";
import { useTakeBack } from "./useTakeBack";

type Charge = AgentMoney["charges"][number];

/** What the agent charges us, with our answers. `isAgent`: only the agent takes one back. `note`: above the list, shown without any charge too. */
export function AgentCharges({ charges, isAgent, note }: { charges: readonly Charge[]; isAgent: boolean; note?: ReactNode }) {
  const { withdraw } = useAgentChargeActions();
  const size = useNarrowWindow() ? "large" : "small";
  const back = useTakeBack((c: Charge) => withdraw.mutateAsync({ id: c.id, expected: c.updatedAt }), "Charge withdrawn");
  if (charges.length === 0 && !note) return null;
  return (
    <SectionCard title={isAgent ? "Your charges to us" : "The agent's charges to us"} bodyClassName="p-0" extra={charges.length > 0 && <CountChip count={charges.length} />}>
      {note && <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-4 py-2.5">{note}</div>}
      <ul className="m-0 list-none p-0">
        {charges.map((c) => (
          <li key={c.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 border-b border-slate-100 px-4 py-2.5 text-[13px] text-slate-700">
            <span className="min-w-0 flex-1 basis-[240px] [overflow-wrap:anywhere]">
              <span className={`${REF} font-semibold text-slate-900`}>{chargePlace(c)}</span>
              <span className="block">{c.what}</span>
              {c.containerNo === 0 && c.sailing.name && <span className="block text-[12px] text-slate-500">{c.sailing.name}</span>}
              {c.reason && <span className="block">Our answer: {c.reason}</span>}
            </span>
            {c.amountHidden ? <span className={HINT}>amount: managers only</span> : <span className="whitespace-nowrap font-semibold tabular-nums text-slate-900">{fmtMoney(c.amount, c.currency, true)}</span>}
            <span className="flex flex-wrap items-center gap-2">
              <Pill tone={CHARGE_STATUS[c.status].tone}>{chargeStatusText(c)}</Pill>
              <span className="text-[11px] text-slate-500">
                {c.status === "waiting" && "since "}
                {formatDayWords(businessDayOf(c.decidedAt ?? c.askedAt))}
              </span>
              {isAgent && c.status === "waiting" && (
                <Button size={size} danger aria-label={`Withdraw the charge for ${chargePlace(c)}`} onClick={() => back.ask(c)}>
                  Withdraw
                </Button>
              )}
            </span>
          </li>
        ))}
      </ul>
      {charges.length > 0 && <p className={`${HINT} m-0 px-4 py-3`}>An accepted charge is what we expect to pay. Send your invoice for it as before.</p>}
      <ConfirmModal {...back.dialog} title="Withdraw this charge?" description="We no longer see it. You can send it again." />
    </SectionCard>
  );
}
