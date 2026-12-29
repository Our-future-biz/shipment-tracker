import { AGENT_HOME } from "@/lib/agentAccount";

// The agent portal's words and links. Pure.

/** A sailing's page in the portal; `agent`: the one our own people look at it as. */
export const agentSailingHref = (sailingId: string, agent?: string): string => `${AGENT_HOME}/${sailingId}${agent ? `?agent=${encodeURIComponent(agent)}` : ""}`;

/** The handling agents the open services name, each once, in the services' order. */
export const agentsOf = (services: readonly { handlingAgentId: string | null; closedAt: string | null }[]): string[] => [...new Set(services.flatMap((s) => (s.handlingAgentId && !s.closedAt ? [s.handlingAgentId] : [])))];

/** Whose portal is shown: the one in the address while a service names it, else the first; "" when no service names any. */
export const agentShown = (agents: readonly string[], asked: string | null): string => (asked && agents.includes(asked) ? asked : (agents[0] ?? ""));

/** Why the box is fuller than its meters say; "" when every shipment has its figures. */
export function agentMissingWords({ weight, volume }: { weight: number; volume: number }): string {
  const one = (n: number, what: string) => (n > 0 ? `${n} ${n === 1 ? "shipment has" : "shipments have"} no full ${what} yet` : "");
  const said = [one(weight, "weight"), one(volume, "volume")].filter(Boolean).join(" and ");
  return said && `${said}: the box is fuller than shown.`;
}

/** The empty list in words: no service yet, or a service with nothing to come. */
export const noAgentSailings = (services: number, agent: boolean): string =>
  services === 0
    ? agent
      ? "No service is assigned to your company yet. Your contact here can assign one."
      : "No open service names this handling agent."
    : "No sailing is still to come.";
