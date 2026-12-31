"use client";

import { useState } from "react";
import { Button, Checkbox } from "antd";
import { AgentCompanySelect } from "@/components/AgentCompanySelect";
import { AppModal } from "@/components/AppModal";
import { useAgentAccounts } from "@/hooks/useAgentAccounts";
import { useAgentBookingsWaiting, useAgentWork, useCoLoadingHandlingAgent, useServiceAgentQueue } from "@/hooks/useCoLoadingServices";
import { useCustomer } from "@/hooks/useCustomers";
import { apiErrorMessage } from "@/lib/api";
import { useMessages } from "@/lib/toast";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { waitingBookingsWords } from "../_lib/attention";
import { agentRunsBoxes, askedOf, shipmentsWords, stillWithAgent } from "../_lib/agentQueue";
import { agentEnd } from "../_lib/services";
import { AgentAccountsLine } from "./AgentAccountsLine";
import { ChangedMeanwhile } from "./ChangedMeanwhile";
import { ReplacedAgentAccounts } from "./ReplacedAgentAccounts";
import { useMeanwhileForm } from "./useMeanwhileForm";

interface HandlingAgentModalProps {
  open: boolean;
  onClose: () => void;
  service: { id: string; name: string; direction: string; handlingAgentId: string | null };
}

// The handling agent a service is worked with at its other end, a company with the Handling agent role in the Customer Database: the agent
// portal is given to that company's accounts. Set by managers.
export function HandlingAgentModal({ open, onClose, service }: HandlingAgentModalProps) {
  const save = useCoLoadingHandlingAgent(service.id);
  const message = useMessages();
  const edited = useMeanwhileForm<{ agent: string | null }>(open, { agent: service.handlingAgentId });
  const { agent } = edited.form;
  const shown = edited.shown.agent;
  const { customer: stored } = useCustomer(open ? shown : null);
  // The bell's list, up to a minute old: said before Save, and the server judges.
  const waiting = useAgentBookingsWaiting().reduce((sum, s) => sum + (s.serviceId === service.id ? s.waiting : 0), 0) + askedOf(useAgentWork().waiting, service.id);

  // Shipments with the agent on an import service leave its list with the service: agreed to first, for the agent they are with.
  const { queue } = useServiceAgentQueue(service.id, open && agentRunsBoxes(service) && shown !== null);
  const still = shown === null || agent === shown ? 0 : stillWithAgent(queue, service.id);
  const [agreedFor, setAgreedFor] = useState<string | null>(null);
  const agreed = still > 0 && agreedFor === `${shown} ${agent} ${still}`;
  // The accounts of the agent just replaced: what becomes of them is asked once the change is saved (D24).
  const { accounts } = useAgentAccounts(open ? shown : null);
  const [replaced, setReplaced] = useState<{ customerId: string; cargo: number } | null>(null);
  const close = () => {
    setAgreedFor(null);
    onClose();
  };

  const handleSave = async () => {
    try {
      // With what the dialog showed: a save over an agent a colleague named meanwhile is refused.
      await save.mutateAsync({ handlingAgentId: agent, expected: shown, ...(agreed ? { despiteCargo: true } : {}) });
      message.success(agent === null ? `No handling agent on "${service.name}" any more` : `Handling agent of "${service.name}" saved`);
      close();
      if (shown !== null && accounts.length > 0) setReplaced({ customerId: shown, cargo: still });
    } catch (err) {
      message.error(apiErrorMessage(err));
      edited.refused(apiErrorMessage(err));
    }
  };

  if (replaced) return <ReplacedAgentAccounts {...replaced} serviceName={service.name} onClose={() => setReplaced(null)} />;

  return (
    <AppModal
      open={open}
      onClose={save.isPending ? () => undefined : close}
      title="Handling agent"
      subtitle={`Who handles "${service.name}" at the ${agentEnd(service.direction)}.`}
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={close} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="primary" loading={save.isPending} disabled={agent === shown || (still > 0 && !agreed)} onClick={handleSave}>
            Save
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <label htmlFor="co-loading-handling-agent" className={LABEL_TEXT}>
          Agent at the {agentEnd(service.direction)}
        </label>
        <AgentCompanySelect id="co-loading-handling-agent" handlingAgents clearable value={agent ?? undefined} onChange={(customerId) => edited.set({ agent: customerId ?? null })} />
        {agent !== null && (
          <p className={`${HINT} m-0`}>
            Agent portal: <AgentAccountsLine customerId={agent} />
          </p>
        )}
        {shown !== null && waiting > 0 && (
          <p className="m-0 text-[13px] text-amber-700" role="status">
            {waitingBookingsWords(waiting)} before the agent is changed: only the agent who sent them can follow them.
          </p>
        )}
        {still > 0 && (
          <div className="flex flex-col gap-2 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-800" role="status">
            <span>
              {shipmentsWords(still)} {still === 1 ? "is" : "are"} still with this agent. With the change {still === 1 ? "it leaves" : "they leave"} its list, and another agent gets only shipments that name it as their Agent: change that on each shipment, or first take back what waits for a box.
            </span>
            <Checkbox checked={agreed} onChange={(e) => setAgreedFor(e.target.checked ? `${shown} ${agent} ${still}` : null)}>
              Change the agent all the same
            </Checkbox>
          </div>
        )}
        <ChangedMeanwhile now={edited.changed.map(() => `Handling agent is now ${shown === null ? "none" : (stored?.companyName ?? "another company")}`)} />
        <p className={`${HINT} m-0`}>A company with the Handling agent role in the Customer Database. Leave it empty when the service has no handling agent.</p>
      </div>
    </AppModal>
  );
}
