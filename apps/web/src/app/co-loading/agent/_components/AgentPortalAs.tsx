"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Select } from "antd";
import { AgentCompanyName } from "@/components/AgentCompanySelect";
import { LoadFailed } from "@/components/LoadFailed";
import { useCoLoadingServices } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { agentsOf, agentShown } from "../../_lib/agentPortal";
import { AgentHome } from "./AgentHome";

// The portal as our own people see it: exactly what the agent picked is shown. The agent is kept in the address.
export function AgentPortalAs() {
  const { services, isLoading, isError, error, refetch } = useCoLoadingServices();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const agents = agentsOf(services);
  const agent = agentShown(agents, searchParams.get("agent"));

  if (isLoading) return <p className={`${HINT} m-0`}>Loading the handling agents…</p>;
  if (isError && services.length === 0) return <LoadFailed what="the handling agents" error={apiErrorMessage(error)} onRetry={() => void refetch()} />;
  if (!agent) return <p className={`${HINT} m-0`}>No open service has a handling agent yet. A manager names one on the service&apos;s page, with Handling agent.</p>;

  const pick = (id: string) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("agent", id);
    params.delete("service");
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  };
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor="agent-portal-as" className={LABEL_TEXT}>
          As seen by
        </label>
        <Select id="agent-portal-as" value={agent} onChange={pick} className="w-[320px] max-w-full" options={agents.map((id) => ({ value: id, label: <AgentCompanyName customerId={id} /> }))} />
        <span className={HINT}>What this agent&apos;s accounts see: no earnings, no links to shipments, and other cargo as figures only. Only the agent can change anything here.</span>
      </div>
      <AgentHome agent={agent} />
    </div>
  );
}
