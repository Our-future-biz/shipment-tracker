// What Warehouse Concept's gate (WarehouseConceptGate) shows. Pure (tested in conceptGate.test.ts).

export type ConceptGateState =
  /** The managers' page for an admin or a manager whose company is not switched: the page alone, without the floor's machinery. */
  | "managersOnly"
  | "loading"
  /** The company's switch could not be read and no answer is kept: said, with Retry - never taken for "not switched". */
  | "unknown"
  /** Not for this user: sent to the dashboard. */
  | "blocked"
  | "open";

export function conceptGateState(s: { loading: boolean; allowed: boolean; unknown: boolean; managersPage: boolean }): ConceptGateState {
  if (!s.allowed && s.managersPage) return "managersOnly";
  if (s.loading) return "loading";
  if (s.allowed) return "open";
  // Review of system-26: a failed first read of the switch answered "not switched", and a switched company's
  // people were sent to the dashboard with "This page is not available".
  if (s.unknown) return "unknown";
  return "blocked";
}
