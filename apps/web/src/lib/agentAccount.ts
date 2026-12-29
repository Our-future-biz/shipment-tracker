// The handling agent's account and where it may go. Pure, so it is tested without React.

/**
 * The account of a person of another company - the handling agent at the origin or the destination of a
 * Co-Loading service. The server refuses the role everywhere but in the agent portal (api lib/agentRole);
 * here it gets the portal and nothing of the rest of the app - no menu, no bell, no search.
 */
export const AGENT_ROLE = "agent";
export const isAgentAccount = (user: { role: string } | null | undefined): boolean => user?.role === AGENT_ROLE;
/** Where an agent lands, and the only pages they open. */
export const AGENT_HOME = "/co-loading/agent";
export const agentPath = (pathname: string): boolean => pathname.replace(/\/$/, "") === AGENT_HOME || pathname.startsWith(`${AGENT_HOME}/`);
