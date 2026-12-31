"use client";

import Link from "next/link";
import { useAgentAccounts } from "@/hooks/useAgentAccounts";
import { agentAccountsLine } from "@/lib/agentAccess";
import { useAuth } from "@/lib/auth/AuthContext";
import { LINK } from "@/styles/ui";
import { canManageServices } from "../_lib/services";

/** The portal accounts of a handling agent, said where the agent is named; a warning when it has none. */
export function AgentAccountsLine({ customerId }: { customerId: string }) {
  const { user } = useAuth();
  const { accounts, loaded } = useAgentAccounts(customerId);
  if (!loaded) return null;
  const line = agentAccountsLine(accounts);
  if (line) return <span>{line}</span>;
  // The users list of Settings; a superadmin's is under Platform, by company.
  const canAdd = canManageServices(user?.role) && user?.role !== "superadmin";
  return (
    <span className="text-amber-700">
      no account yet, so nobody of this agent can open the agent portal
      {canAdd && (
        <>
          {": "}
          <Link href="/settings/users" className={LINK}>
            add one in Settings → Users
          </Link>
        </>
      )}
    </span>
  );
}
