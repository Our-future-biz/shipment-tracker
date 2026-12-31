"use client";

import { BackLink } from "@/components/BackLink";
import { isAgentAccount } from "@/lib/agentAccount";
import { useAuth } from "@/lib/auth/AuthContext";
import { AgentFrame } from "./AgentFrame";
import { AgentPortalAs } from "./AgentPortalAs";
import { AgentHome } from "./AgentHome";

// The handling agent's home (lib/agentAccount): their queue on import services, and their sailings. Our own people see it as an agent they pick,
// here and on Co-Loading's Agent portal tab.
export function AgentPortal() {
  const { user } = useAuth();
  if (!user) return null;
  return isAgentAccount(user) ? (
    <AgentFrame>
      <AgentHome />
    </AgentFrame>
  ) : (
    <AgentFrame back={<BackLink href="/co-loading" className="mb-2">Co-Loading</BackLink>}>
      <AgentPortalAs />
    </AgentFrame>
  );
}
