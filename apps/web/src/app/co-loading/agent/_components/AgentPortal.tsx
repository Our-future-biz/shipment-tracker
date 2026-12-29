"use client";

import { Button } from "antd";
import { LogoutOutlined } from "@ant-design/icons";
import { BackLink } from "@/components/BackLink";
import { SectionCard } from "@/components/SectionCard";
import { isAgentAccount } from "@/lib/agentAccount";
import { useAuth } from "@/lib/auth/AuthContext";
import { PAGE_SUBTITLE, PAGE_TITLE } from "@/styles/ui";

// The handling agent's home, the only page of the app their account opens (lib/agentAccount). Their sailings
// come here with the next steps of the portal; the account and its way in are ready.
export function AgentPortal() {
  const { user, company, logout } = useAuth();
  const agent = isAgentAccount(user);
  return (
    <div className="mx-auto max-w-5xl p-6">
      {!agent && <BackLink href="/co-loading" className="mb-2">Co-Loading</BackLink>}
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className={`${PAGE_TITLE} mb-1`}>Agent portal</h1>
          <p className={PAGE_SUBTITLE}>{agent ? `${user?.displayName || user?.email}${company?.name ? ` · working with ${company.name}` : ""}` : "What a handling agent sees after signing in."}</p>
        </div>
        {agent && (
          <Button icon={<LogoutOutlined />} onClick={logout}>
            Sign out
          </Button>
        )}
      </div>
      <SectionCard title="Sailings to come">
        <p className="text-[13px] text-slate-600">There are no sailings to show yet. The sailings you handle will be listed here.</p>
      </SectionCard>
    </div>
  );
}
