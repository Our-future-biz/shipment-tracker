"use client";

import { SectionCard } from "@/components/SectionCard";
import { useAgentMoney } from "@/hooks/useCoLoadingServices";
import { businessDayOf, formatDayWords } from "@/lib/date";
import { EMPTY_STATE, HINT, REF } from "@/styles/ui";
import { chargeWords } from "../../_lib/agentBooking";
import { matches } from "../../_lib/agentHome";
import { changedWords } from "../../_lib/agentMoney";
import { RefreshFailed } from "../../_components/ReadFailed";
import { AgentCharges } from "./AgentCharges";
import { ChargeFromHome } from "./ChargeFromHome";

// The agent's money on the picked service (Council Outlay 18, step 9): the amounts agreed for its bookings beside what we made of them since,
// and its own charges to us. Lines that only our side added are not told.
export function AgentMoneyCard({ agent, service, search }: { agent?: string; service: { id: string; direction: string }; search: string }) {
  const { money, isLoading, isError, refreshFailed, refetch } = useAgentMoney(agent);
  const isAgent = !agent;
  if (isLoading) return null;
  if (isError || !money) return <RefreshFailed boxed what="amounts" onRetry={refetch} />;
  const bookings = money.bookings.filter((b) => b.serviceId === service.id && matches(search, [b.jobNumber, b.shipper, b.consignee, b.reference]));
  const charges = money.charges.filter((c) => c.serviceId === service.id && matches(search, [c.jobNumber, c.what, c.sailing.name]));
  return (
    <>
      <AgentCharges charges={charges} isAgent={isAgent} note={isAgent && <ChargeFromHome service={service} />} />
      {bookings.length > 0 && (
        <SectionCard title="Amounts we agreed" bodyClassName="p-0">
          {refreshFailed && <RefreshFailed what="amounts" onRetry={refetch} />}
          {!money.changesRead && <p className={`${EMPTY_STATE} m-0`}>What we changed since could not be read just now: the amounts are shown as they were agreed.</p>}
          <ul className="m-0 max-h-[560px] list-none overflow-auto p-0">
            {bookings.map((b) => (
              <li key={b.id} className="flex flex-wrap items-start gap-x-4 gap-y-1 border-b border-slate-100 px-4 py-2.5 text-[13px] text-slate-700">
                <span className="min-w-0 flex-1 basis-[240px] [overflow-wrap:anywhere]">
                  <span className={`${REF} font-semibold text-slate-900`}>{[b.jobNumber || "(no number yet)", b.reference].filter(Boolean).join(" · ")}</span>
                  <span className="block">{[b.shipper, b.consignee].filter(Boolean).join(" → ")}</span>
                  {b.acceptedAt && <span className="block text-[12px] text-slate-500">accepted {formatDayWords(businessDayOf(b.acceptedAt))}</span>}
                </span>
                <span className="min-w-0 flex-1 basis-[280px] tabular-nums">
                  {b.charges.map((c, i) => (
                    <span key={i} className="block">
                      {chargeWords(c)}
                      {changedWords(c) && <span className="block font-semibold text-amber-700">{changedWords(c)}</span>}
                    </span>
                  ))}
                </span>
              </li>
            ))}
          </ul>
          <p className={`${HINT} m-0 px-4 py-3`}>
            {money.more && "Older bookings are not listed. "}Revenue: what you pay us. Collectable: what we collect from the consignee for you.
          </p>
        </SectionCard>
      )}
    </>
  );
}
