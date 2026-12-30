"use client";

import { Button } from "antd";
import { AgentCompanySelect } from "@/components/AgentCompanySelect";
import { AppModal } from "@/components/AppModal";
import { useCoLoadingHandlingAgent } from "@/hooks/useCoLoadingServices";
import { useCustomer } from "@/hooks/useCustomers";
import { apiErrorMessage } from "@/lib/api";
import { useMessages } from "@/lib/toast";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { agentEnd } from "../_lib/services";
import { ChangedMeanwhile } from "./ChangedMeanwhile";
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

  const handleSave = async () => {
    try {
      // With what the dialog showed: a save over an agent a colleague named meanwhile is refused.
      await save.mutateAsync({ handlingAgentId: agent, expected: shown });
      message.success(agent === null ? `No handling agent on "${service.name}" any more` : `Handling agent of "${service.name}" saved`);
      onClose();
    } catch (err) {
      message.error(apiErrorMessage(err));
      edited.refused(apiErrorMessage(err));
    }
  };

  return (
    <AppModal
      open={open}
      onClose={save.isPending ? () => undefined : onClose}
      title="Handling agent"
      subtitle={`Who handles "${service.name}" at the ${agentEnd(service.direction)}.`}
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="primary" loading={save.isPending} disabled={agent === shown} onClick={handleSave}>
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
        <ChangedMeanwhile now={edited.changed.map(() => `Handling agent is now ${shown === null ? "none" : (stored?.companyName ?? "another company")}`)} />
        <p className={`${HINT} m-0`}>A company with the Handling agent role in the Customer Database. Leave it empty when the service has no handling agent.</p>
      </div>
    </AppModal>
  );
}
