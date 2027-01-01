import { AGENT_HOME } from "@/lib/agentAccount";
import { agentRunsBoxes } from "./agentQueue";
import { cutoffState } from "./sailings";

// The agent portal's words and links. Pure.

const query = (params: Record<string, string | undefined>): string => {
  const said = Object.entries(params).flatMap(([k, v]) => (v ? [`${k}=${encodeURIComponent(v)}`] : []));
  return said.length > 0 ? `?${said.join("&")}` : "";
};

/** A sailing's page in the portal; `agent`: the one our own people look at it as; `book`: its booking form opens with it. */
export const agentSailingHref = (sailingId: string, agent?: string, book = false): string => `${AGENT_HOME}/${sailingId}${query({ agent, book: book ? "1" : undefined })}`;

/** The portal's home, at one of its services. */
export const agentHomeHref = (agent?: string, service?: string): string => `${AGENT_HOME}${query({ agent, service })}`;

type Dated = { stage: string; direction: string; cutoffDate: string | null; cutoffTime?: string; departureDate: string | null };

/** Its departure day has passed and it has not left: nothing goes on it until it gets a new date (the server refuses it too). */
export const awaitsDeparture = (s: Pick<Dated, "stage" | "departureDate">, today: string): boolean => (s.stage === "open" || s.stage === "closed") && s.departureDate !== null && s.departureDate < today;

/** Cargo is still taken on it. */
export const takesCargo = (s: Pick<Dated, "stage" | "departureDate">, today: string): boolean => s.stage === "open" && !awaitsDeparture(s, today);

/** Where an agent's sailing stands beside today, in a few words; none when it is simply open. That it is closed for cargo its stage says. `today` is Prague's. */
export function agentSailingMarks(s: Dated, today: string): { tone: "amber" | "slate"; text: string }[] {
  if (awaitsDeparture(s, today)) return [{ tone: "slate", text: s.stage === "open" ? "Closed for cargo: awaiting departure" : "Awaiting departure" }];
  const waits = s.stage === "open" || s.stage === "closed";
  return [
    ...(waits && s.departureDate === today ? [{ tone: "amber" as const, text: "Departs today" }] : []),
    ...(s.stage === "open" && cutoffState(s.cutoffDate, today, s.cutoffTime) === "passed" ? [{ tone: "amber" as const, text: agentRunsBoxes(s) ? "Cut-off passed" : "Cut-off passed: late booking on request" }] : []),
  ];
}

/** Why cargo cannot be added on a sailing's page, or null. */
export const noCargoWords = (s: Pick<Dated, "stage" | "departureDate">, today: string): string | null =>
  s.stage !== "open" ? "This sailing is closed for cargo: nothing can be added to it." : awaitsDeparture(s, today) ? "The departure date of this sailing has passed: nothing can be added until we give it a new date. Ask us." : null;

/** That a list stops before its end; "" when it holds everything. */
export const notAllWords = (listed: number, total: number, what: string): string => (total > listed ? `${listed.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} ${what} are listed.` : "");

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

/** One service's list of sailings to come is empty: what to do then. */
export const noSailingsWords = (s: { direction: string }, agent: boolean): string => `No ${agentRunsBoxes(s) ? "box" : "sailing"} of this service is planned yet.${agent ? (agentRunsBoxes(s) ? " Press Propose a box above to suggest one, or ask your contact here." : " Ask your contact here when the next one is planned: it is shown here as soon as we enter it.") : ""}`;

/** What to do on the home, in one line. */
export const homeHelp = (s: { direction: string }): string =>
  agentRunsBoxes(s) ? "Mark cargo received when it comes to your warehouse, then put it in a box. Cargo that is not in your list yet: Book cargo." : "Press Book cargo on a sailing. The cargo holds its room in the box at once and waits for our answer.";
