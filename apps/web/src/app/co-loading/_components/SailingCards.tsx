"use client";

import { useState } from "react";
import { DownOutlined, UpOutlined } from "@ant-design/icons";
import { Pill } from "@/components/Pill";
import { useSailingAgentBox, useSailingMasterJob, useSailingScreening } from "@/hooks/useCoLoadingServices";
import { CARD, CARD_TITLE } from "@/styles/ui";
import { agentBoxGlance, masterJobGlance, screeningGlance, type CardGlance } from "../_lib/inTheBox";
import { SailingAgentBoxCard } from "./SailingAgentBoxCard";
import { SailingMasterJobCard } from "./SailingMasterJobCard";
import { SailingScreeningCard } from "./SailingScreeningCard";

// The three cards over a sailing's shipments as one row (Council Outlay 19, K11): each says in a few words how it stands - what
// wants a look is said there, never hidden - and opens under the row. One that has nothing to show for this sailing is left out.
export function SailingCards({ sailingId, sailingName, closed }: { sailingId: string; sailingName: string; closed: boolean }) {
  const masterJob = useSailingMasterJob(sailingId);
  const agentBox = useSailingAgentBox(sailingId);
  const screening = useSailingScreening(sailingId);
  const [open, setOpen] = useState<string | null>(null);
  const cards = [
    { key: "masterJob", title: "Master Job", glance: masterJobGlance(masterJob.data, masterJob.isError), card: <SailingMasterJobCard sailingId={sailingId} sailingName={sailingName} closed={closed} /> },
    { key: "agent", title: "From the handling agent", glance: agentBoxGlance(agentBox.data, agentBox.isError), card: <SailingAgentBoxCard sailingId={sailingId} closed={closed} /> },
    { key: "screening", title: "Sanctions screening", glance: screeningGlance(screening.screening, screening.isError, screening.isLoading), card: <SailingScreeningCard sailingId={sailingId} /> },
  ].filter((c): c is typeof c & { glance: CardGlance } => c.glance !== null);
  if (cards.length === 0) return null;
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {cards.map((c) => {
          const on = open === c.key;
          return (
            <button
              key={c.key}
              type="button"
              aria-expanded={on}
              onClick={() => setOpen(on ? null : c.key)}
              className={`${CARD} flex min-w-0 flex-1 basis-[260px] cursor-pointer flex-wrap items-center gap-x-2.5 gap-y-1 px-4 py-2 text-left transition-colors hover:bg-indigo-50/60 ${on ? "!border-indigo-500 !bg-indigo-50" : ""}`}
            >
              <span className={CARD_TITLE}>{c.title}</span>
              <Pill tone={c.glance.tone} className="min-w-0 max-w-full !whitespace-normal [overflow-wrap:anywhere]">
                {c.glance.text}
              </Pill>
              <span className="flex-1" />
              {on ? <UpOutlined className="shrink-0 text-[10px] !text-slate-500" /> : <DownOutlined className="shrink-0 text-[10px] !text-slate-500" />}
            </button>
          );
        })}
      </div>
      {cards.find((c) => c.key === open)?.card}
    </>
  );
}
