"use client";

import { useState } from "react";
import { SectionCard } from "@/components/SectionCard";
import { PORTAL_WORDS } from "../../_lib/agentHome";

// What the portal's words mean, folded until it is asked for.
export function AgentWords() {
  const [open, setOpen] = useState(false);
  return (
    <SectionCard title="What the words mean" fold={{ open, onToggle: () => setOpen(!open) }}>
      <dl className="m-0 grid grid-cols-1 gap-x-8 gap-y-2.5 md:grid-cols-2">
        {PORTAL_WORDS.map(([word, meaning]) => (
          <div key={word} className="text-[13px]">
            <dt className="font-semibold text-slate-900">{word}</dt>
            <dd className="m-0 text-slate-700">{meaning}</dd>
          </div>
        ))}
      </dl>
    </SectionCard>
  );
}
