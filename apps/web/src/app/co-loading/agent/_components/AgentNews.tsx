"use client";

import Link from "next/link";
import { Button } from "antd";
import { CountChip, SectionCard } from "@/components/SectionCard";
import { useAgentNews } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { businessDayOf, formatDayWords } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import { HINT, LINK } from "@/styles/ui";
import { agentSailingHref } from "../../_lib/agentPortal";

// What we did since the agent's account last took it off (Council Outlay 18, T3): on all of its services. Our own people looking at the portal read it and take nothing off.
export function AgentNews({ agent }: { agent?: string }) {
  const { news, isError, seen } = useAgentNews(agent);
  const message = useMessages();
  if (isError) return <p className={`${HINT} m-0`}>What is new could not be read. It is tried again within a minute.</p>;
  if (news.length === 0) return null;
  const read = async () => {
    try {
      await seen.mutateAsync(news.map((n) => n.id));
    } catch (err) {
      message.error(apiErrorMessage(err));
    }
  };
  return (
    <SectionCard
      title="News"
      bodyClassName="p-0"
      extra={
        <span className="flex items-center gap-2">
          <CountChip count={news.length} />
          {!agent && (
            <Button size="small" loading={seen.isPending} onClick={() => void read()}>
              Mark all as read
            </Button>
          )}
        </span>
      }
    >
      <ul className="m-0 max-h-[260px] list-none overflow-auto p-0">
        {news.map((n) => (
          <li key={n.id} className="flex flex-col gap-0.5 border-b border-slate-100 px-4 py-2 last:border-b-0 sm:flex-row sm:items-baseline sm:gap-3">
            <span className="min-w-0 text-[13px] text-slate-800 [overflow-wrap:anywhere] sm:flex-1">
              {n.text}
              <span className="block text-[12px] text-slate-500">
                {n.service}
                {n.sailingId && (
                  <>
                    {" · "}
                    <Link href={agentSailingHref(n.sailingId, agent)} className={LINK}>
                      {n.sailing || "The sailing"}
                    </Link>
                  </>
                )}
              </span>
            </span>
            <span className="text-[12px] text-slate-500 tabular-nums sm:shrink-0">{formatDayWords(businessDayOf(n.at))}</span>
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}
