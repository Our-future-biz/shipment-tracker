"use client";

import { useState, type ReactNode } from "react";
import { Button } from "antd";
import { ConfirmModal } from "@/components/ConfirmModal";
import { Pill } from "@/components/Pill";
import { CountChip, SectionCard } from "@/components/SectionCard";
import { useAgentChargeActions, type AgentMoney } from "@/hooks/useCoLoadingServices";
import { useNarrowWindow } from "@/hooks/useNarrowWindow";
import { apiErrorMessage } from "@/lib/api";
import { businessDayOf, formatDayWords } from "@/lib/date";
import { fmtMoney } from "@/lib/money";
import { useMessages } from "@/lib/toast";
import { HINT, REF } from "@/styles/ui";
import { CHARGE_STATUS, chargePlace } from "../../_lib/agentMoney";

type Charge = AgentMoney["charges"][number];

/** What the agent charges us, with our answers. `isAgent`: only the agent takes one back. `note`: above the list, shown without any charge too. */
export function AgentCharges({ charges, isAgent, note }: { charges: readonly Charge[]; isAgent: boolean; note?: ReactNode }) {
  const { withdraw } = useAgentChargeActions();
  const message = useMessages();
  const size = useNarrowWindow() ? "large" : "small";
  const [leaving, setLeaving] = useState<Charge | null>(null);
  const confirm = async () => {
    if (!leaving) return;
    try {
      await withdraw.mutateAsync({ id: leaving.id, expected: leaving.updatedAt });
      message.success("Charge withdrawn");
    } catch (err) {
      message.error(apiErrorMessage(err));
    }
    setLeaving(null);
  };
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
            <span className="whitespace-nowrap font-semibold tabular-nums text-slate-900">{fmtMoney(c.amount, c.currency, true)}</span>
            <span className="flex flex-wrap items-center gap-2">
              <Pill tone={CHARGE_STATUS[c.status].tone}>{CHARGE_STATUS[c.status].text}</Pill>
              <span className="text-[11px] text-slate-500">
                {c.status === "waiting" && "since "}
                {formatDayWords(businessDayOf(c.decidedAt ?? c.askedAt))}
              </span>
              {isAgent && c.status === "waiting" && (
                <Button size={size} danger aria-label={`Withdraw the charge for ${chargePlace(c)}`} onClick={() => setLeaving(c)}>
                  Withdraw
                </Button>
              )}
            </span>
          </li>
        ))}
      </ul>
      {charges.length > 0 && <p className={`${HINT} m-0 px-4 py-3`}>An accepted charge is what we expect to pay. Send your invoice for it as before.</p>}
      <ConfirmModal open={leaving !== null} onClose={() => setLeaving(null)} onConfirm={() => void confirm()} loading={withdraw.isPending} danger title="Withdraw this charge?" description="We no longer see it. You can send it again." confirmLabel="Withdraw" />
    </SectionCard>
  );
}
