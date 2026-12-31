"use client";

import { useState } from "react";
import { Button } from "antd";
import { ConfirmModal } from "@/components/ConfirmModal";
import { Pill } from "@/components/Pill";
import { CountChip, SectionCard } from "@/components/SectionCard";
import { useAgentChangeActions, type AgentChange } from "@/hooks/useCoLoadingServices";
import { useNarrowWindow } from "@/hooks/useNarrowWindow";
import { apiErrorMessage } from "@/lib/api";
import { businessDayOf, formatDayWords } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import { HINT, REF } from "@/styles/ui";
import { CHANGE_KIND_LABEL, CHANGE_STATUS, changeLines } from "../../_lib/agentChange";

/** What the agent asked to change or cancel of its accepted bookings, and what we answered. `isAgent`: only the agent withdraws. */
export function AgentChanges({ changes, isAgent }: { changes: AgentChange[]; isAgent: boolean }) {
  const { withdraw } = useAgentChangeActions();
  const message = useMessages();
  const size = useNarrowWindow() ? "large" : "small";
  const [leaving, setLeaving] = useState<AgentChange | null>(null);
  const confirm = async () => {
    if (!leaving) return;
    try {
      await withdraw.mutateAsync({ id: leaving.id, expected: leaving.updatedAt });
      message.success("Withdrawn");
    } catch (err) {
      message.error(apiErrorMessage(err));
    }
    setLeaving(null);
  };
  if (changes.length === 0) return null;
  return (
    <SectionCard title={isAgent ? "Changes you asked for" : "Changes the agent asked for"} bodyClassName="p-0" extra={<CountChip count={changes.length} />}>
      <ul className="m-0 list-none p-0">
        {changes.map((c) => (
          <li key={c.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 border-b border-slate-100 px-4 py-2.5 text-[13px] text-slate-700">
            <span className={`${REF} font-semibold`}>{c.jobNumber || "(no number yet)"}</span>
            <span className="min-w-0 flex-1 basis-[240px] [overflow-wrap:anywhere]">
              <span className="font-semibold">{CHANGE_KIND_LABEL[c.kind]}</span>
              {c.asked &&
                changeLines(c.was, c.asked).map((l) => (
                  <span key={l.what} className="block">
                    {l.what}: {l.was} → {l.asked}
                  </span>
                ))}
              {c.note && <span className="block text-[12px] text-slate-500">{c.note}</span>}
              {c.reason && <span className="block">Our answer: {c.reason}</span>}
            </span>
            <span className="flex flex-wrap items-center gap-2">
              <Pill tone={CHANGE_STATUS[c.status].tone}>{CHANGE_STATUS[c.status].text}</Pill>
              <span className="text-[11px] text-slate-500">
                {c.status === "waiting" && "since "}
                {formatDayWords(businessDayOf(c.decidedAt ?? c.askedAt))}
              </span>
              {isAgent && c.status === "waiting" && (
                <Button size={size} danger aria-label={`Withdraw the request for ${c.jobNumber}`} onClick={() => setLeaving(c)}>
                  Withdraw
                </Button>
              )}
            </span>
          </li>
        ))}
      </ul>
      <p className={`${HINT} m-0 px-4 py-3`}>Answers stay here for 30 days.</p>
      <ConfirmModal open={leaving !== null} onClose={() => setLeaving(null)} onConfirm={() => void confirm()} loading={withdraw.isPending} danger title="Withdraw this request?" description="The booking stays as it is. You can ask again." confirmLabel="Withdraw" />
    </SectionCard>
  );
}
