"use client";

import { useState } from "react";
import { Button, Checkbox } from "antd";
import { AppModal } from "@/components/AppModal";
import { useAgentAccounts, useAgentAccountsDeactivate } from "@/hooks/useAgentAccounts";
import { useCoLoadingServices } from "@/hooks/useCoLoadingServices";
import { useCustomer } from "@/hooks/useCustomers";
import { accountsWords, accessWords } from "@/lib/agentAccess";
import { apiErrorMessage } from "@/lib/api";
import { useMessages } from "@/lib/toast";
import { shipmentsWords } from "../_lib/agentQueue";

interface ReplacedAgentAccountsProps {
  /** The agent that was replaced. */
  customerId: string;
  /** Its shipments that were still with it on the service. */
  cargo: number;
  serviceName: string;
  onClose: () => void;
}

// After a manager put another agent, or none, on a service: whether the accounts of the one before stay (Council Outlay 18, D24).
export function ReplacedAgentAccounts({ customerId, cargo, serviceName, onClose }: ReplacedAgentAccountsProps) {
  const { accounts } = useAgentAccounts(customerId);
  const { customer } = useCustomer(customerId);
  const { services, isLoading, isError } = useCoLoadingServices();
  const deactivate = useAgentAccountsDeactivate();
  const message = useMessages();
  const [kept, setKept] = useState<string[]>([]);
  const chosen = accounts.filter((a) => !kept.includes(a.id));
  const others = services.filter((s) => s.handlingAgentId === customerId);
  const name = customer?.companyName ?? "The agent";

  const handleDeactivate = async () => {
    const failed = await deactivate.mutateAsync(chosen.map((a) => a.id));
    if (failed.length > 0) return message.error(`${accountsWords(failed.length)} not deactivated: ${apiErrorMessage(failed[0])}`);
    message.success(`${accountsWords(chosen.length)} deactivated`);
    onClose();
  };

  return (
    <AppModal
      open
      onClose={deactivate.isPending ? () => undefined : onClose}
      title="Accounts of the agent before"
      subtitle={`${name} no longer handles "${serviceName}".`}
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={deactivate.isPending}>
            Keep them
          </Button>
          <Button danger type={others.length > 0 ? "default" : "primary"} loading={deactivate.isPending} disabled={chosen.length === 0 || isLoading} onClick={handleDeactivate}>
            Deactivate {accountsWords(chosen.length)}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3 text-[13px] text-slate-700">
        {others.length > 0 ? (
          <p className="m-0 text-amber-700" role="status">
            It still handles {others.map((s) => `"${s.name}"`).join(", ")}: without its accounts it can no longer work there.
          </p>
        ) : isError ? (
          <p className="m-0 text-amber-700">Whether it handles another service could not be read: check before you deactivate.</p>
        ) : (
          !isLoading && <p className="m-0">It handles no other Co-Loading service. Its people can still sign in, but find nothing there.</p>
        )}
        {cargo > 0 && <p className="m-0 text-amber-700">{shipmentsWords(cargo)} of this service {cargo === 1 ? "was" : "were"} still with it.</p>}
        <div className="flex flex-col gap-2">
          {accounts.map((a) => (
            <Checkbox key={a.id} checked={!kept.includes(a.id)} onChange={(e) => setKept(e.target.checked ? kept.filter((id) => id !== a.id) : [...kept, a.id])}>
              {a.displayName ? `${a.displayName} (${a.email})` : a.email}
              {a.access && <span className="block text-[12px] text-slate-500">{accessWords(a.access, new Date()).text}</span>}
            </Checkbox>
          ))}
        </div>
      </div>
    </AppModal>
  );
}
