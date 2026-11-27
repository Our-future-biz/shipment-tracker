"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { formatDate } from "@/lib/date";
import { Badge } from "@/components/Badge";
import { SectionCard } from "@/components/SectionCard";
import { HINT, LINK } from "@/styles/ui";
import type { interfaces } from "@/lib/api/client";

export const GO_CHECKLIST_KEY = ["trucking-go-checklist"] as const;

const STATE: Record<interfaces.GoItem["state"], { tone: "g" | "a" | "r"; label: string }> = {
  ok: { tone: "g", label: "Done" },
  warn: { tone: "a", label: "Look at" },
  todo: { tone: "r", label: "To do" },
};

// Ready for the go (Owl Council 3, step 8): what must be true before the company's Trucking pilot starts, read from
// what is set up - the switch and its pilot desk, the hauliers, the price lists valid on the cut-over day, the
// settings. "To do" holds the go; "Look at" is to decide on. Read only.
export function GoChecklistCard() {
  const { data, isLoading, isError } = useQuery({ queryKey: GO_CHECKLIST_KEY, queryFn: () => api.trucking.truckingGoChecklist() });
  const list = data?.checklist;
  return (
    <SectionCard title="Ready for the go">
      {isLoading && <span className={HINT}>Reading what is set up…</span>}
      {isError && <span className="text-[13px] text-red-600">The checklist could not be read just now.</span>}
      {list && (
        <>
          <div className="flex items-center gap-2 flex-wrap mb-3">
            <Badge tone={list.ready ? "g" : "r"}>{list.ready ? "Ready" : "Not ready"}</Badge>
            <span className="text-[13px] text-slate-700">
              Read for {formatDate(list.day)}
              {list.ready ? ": nothing is left to do. Look at the yellow ones before the go." : ": the red ones hold the go."}
            </span>
          </div>
          <ul className="list-none m-0 p-0">
            {list.items.map((i) => (
              <li key={i.key} className="flex items-start gap-3 py-2 border-t border-slate-100">
                <Badge tone={STATE[i.state].tone} className="shrink-0 mt-0.5">
                  {STATE[i.state].label}
                </Badge>
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-semibold text-slate-900">
                    {i.href ? (
                      <Link href={i.href} className={LINK}>
                        {i.title}
                      </Link>
                    ) : (
                      i.title
                    )}
                  </div>
                  <div className="text-[13px] text-slate-700">{i.detail}</div>
                  {i.lines.length > 0 && (
                    <ul className="m-0 mt-1 pl-4 text-[12px] text-slate-600">
                      {i.lines.map((l) => (
                        <li key={l}>{l}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </SectionCard>
  );
}
