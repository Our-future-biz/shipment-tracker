// The accounts that have one part of the app only, and where that is: the warehouse hand's floor mode and the
// handling agent's portal. Pure, so AppShell's redirects are tested without React.

import { AGENT_HOME, agentPath, isAgentAccount } from "./agentAccount";
import { isWarehouseHand, WAREHOUSE_HAND_HOME, warehouseHandPath } from "./warehouseHand";

/** The home of an account that has one part of the app only; null for everybody else. */
export function onlyHomeOf(user: { role: string } | null | undefined): string | null {
  if (isWarehouseHand(user)) return WAREHOUSE_HAND_HOME;
  if (isAgentAccount(user)) return AGENT_HOME;
  return null;
}

/** The home such an account is taken to from `pathname`; null where it may stay, and for everybody else. */
export function sentHomeFrom(user: { role: string } | null | undefined, pathname: string): string | null {
  const home = onlyHomeOf(user);
  if (!home) return null;
  return (isAgentAccount(user) ? agentPath : warehouseHandPath)(pathname) ? null : home;
}
