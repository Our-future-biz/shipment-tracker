"use client";

import { AgentCompanyName } from "@/components/AgentCompanySelect";
import { SectionCard } from "@/components/SectionCard";
import { useCoLoadingAgentManifest, type CoLoadingService } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { useMessages } from "@/lib/toast";
import { BTN, HINT, LINK } from "@/styles/ui";
import { agentEnd } from "../_lib/services";
import { AgentAccountsLine } from "./AgentAccountsLine";
import { AgentChargesCard } from "./AgentChargesCard";
import { AgentPapersCard } from "./AgentPapersCard";

// A service's handling agent: who it is and what it sees, its charges and its files. What it asks about the
// shipments themselves is on the Work tab, with the sailings.
export function ServiceAgentTab({ service, agentId, isManager, waiting, onChangeAgent }: { service: CoLoadingService; agentId: string; isManager: boolean; /** Its charges and files to answer; null while they are not read. */ waiting: number | null; onChangeAgent: () => void }) {
  const manifest = useCoLoadingAgentManifest(service.id);
  const message = useMessages();
  const mayChange = isManager && !service.closedAt;

  const setManifest = async (on: boolean) => {
    try {
      await manifest.mutateAsync({ on, expected: service.agentManifest });
      message.success(on ? "The agent sees the whole box once it is closed for cargo" : "The agent sees other cargo as figures only");
    } catch (err) {
      message.error(apiErrorMessage(err));
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <SectionCard
        title="Handling agent"
        extra={
          mayChange && (
            <button type="button" className={BTN} onClick={onChangeAgent}>
              Change
            </button>
          )
        }
      >
        <div className="flex flex-col gap-1.5 text-[13px] text-slate-700 [overflow-wrap:anywhere]">
          <p className="m-0">
            At the {agentEnd(service.direction)}: <AgentCompanyName customerId={agentId} /> · <AgentAccountsLine customerId={agentId} />
          </p>
          {service.direction === "export" && service.agentManifest !== undefined && (
            <p className="m-0 flex flex-wrap items-center gap-2">
              {service.agentManifest ? "Once a box is closed for cargo, the agent sees every shipment in it: HBL, shipper, consignee and cargo." : "The agent sees other cargo in a box as figures only."}
              {mayChange && (
                <button type="button" onClick={() => void setManifest(!service.agentManifest)} disabled={manifest.isPending} className={`${LINK} text-[13px]`}>
                  {service.agentManifest ? "Show figures only" : "Show the whole box"}
                </button>
              )}
            </p>
          )}
        </div>
      </SectionCard>
      <AgentChargesCard serviceId={service.id} />
      <AgentPapersCard serviceId={service.id} />
      {waiting === 0 && <p className={`${HINT} m-0`}>No charge or file of the agent waits for an answer.</p>}
    </div>
  );
}
