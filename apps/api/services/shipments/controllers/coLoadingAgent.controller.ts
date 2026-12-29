import { api, type Query } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import type { AgentBox, AgentSailing, AgentSailings } from "../interfaces/interfaces";
import { coLoadingAgentService } from "../services/coLoadingAgent.service";

// The agent portal: the only endpoints a handling agent's account reaches besides its own session
// (lib/agentRole AGENT_ROLE_OPEN). They answer lib/coLoadingAgent's fields and nothing else.
// `agent`: for our own people, whose portal to show; an agent's account always gets its own.

export const coLoadingAgentSailings = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/agent/sailings" },
  async ({ agent }: { agent?: Query<string & MaxLen<36>> }): Promise<AgentSailings> => {
    return coLoadingAgentService.sailings(getAuthData()!, agent);
  },
);

export const coLoadingAgentSailing = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/agent/sailings/:id" },
  async ({ id, agent }: { id: string; agent?: Query<string & MaxLen<36>> }): Promise<{ sailing: AgentSailing; box: AgentBox }> => {
    return coLoadingAgentService.sailing(id, getAuthData()!, agent);
  },
);
