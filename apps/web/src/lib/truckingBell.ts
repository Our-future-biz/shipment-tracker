// The Trucking lines of the bell: the bold title of a line by its kind.

/**
 * "Rejected · LCZ…", "Not confirmed · LCZ…", "Contract list ends · Alfa 2026". A contract list about to end was
 * titled "Not confirmed" like an order (Test Council S12-07); a kind this screen does not know yet reads by its
 * name only, never as another kind.
 */
export function truckingBellTitle(kind: string, name: string): string {
  if (kind === "REJECTED") return `Rejected · ${name}`;
  if (kind === "NOT_CONFIRMED") return `Not confirmed · ${name}`;
  if (kind === "SELL_LIST_ENDING") return `Contract list ends · ${name}`;
  // A manager's answer: its title says it whole (Council Outlay 16, D15).
  return name;
}

export const TRUCKING_APPROVALS_HREF = "/trucking/managers?tab=approvals";

/** For an admin: what no manager at work today may answer (Owl Council 4, K31); null when there is none. */
export const truckingNobodyTitle = (nobody: number): string | null => (nobody > 0 ? `Trucking: nobody at work can approve ${nobody}` : null);

/** For a manager: what they may answer in Trucking, as one line (Council Outlay 16, D16); null when nothing is. */
export const truckingApprovalsTitle = (yours: number): string | null => (yours > 0 ? `Trucking: ${yours} waiting for a manager` : null);
