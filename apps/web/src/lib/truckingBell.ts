import type { interfaces } from "@/lib/api";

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

/** What the bell has of Trucking → Managers → Approvals: the answer (null before it is in) and whether reading it failed. */
export interface TruckingApprovalsRead {
  approvals: Pick<interfaces.TruckingManagersApprovals, "queues" | "yours" | "nobody" | "countsAtLeast"> | null;
  isError: boolean;
}

/** The line when nothing of it could be read: "nothing waits" would be a guess. */
export const TRUCKING_APPROVALS_UNREAD = "Trucking: the approvals could not be read";

// The server counts over the queues it read: with one not read, or a part the count is made over, a figure is "at least".
// A part it is not made over (the answers given; who is at work, for `yours`) leaves it exact.
const atLeast = (a: NonNullable<TruckingApprovalsRead["approvals"]>, count: "yours" | "nobody"): boolean => Object.values(a.queues).includes(null) || a.countsAtLeast[count];
const nothingRead = ({ approvals, isError }: TruckingApprovalsRead): boolean => (approvals ? Object.values(approvals.queues).every((q) => q === null) : isError);

/**
 * For a manager: what they may answer in Trucking, as one line (Council Outlay 16, D16): "2+" when a part was not read,
 * TRUCKING_APPROVALS_UNREAD when nothing was, as the operations approvals' line; null when nothing is known to wait.
 */
export function truckingApprovalsTitle(read: TruckingApprovalsRead): string | null {
  if (nothingRead(read)) return TRUCKING_APPROVALS_UNREAD;
  const a = read.approvals;
  return a && a.yours > 0 ? `Trucking: ${a.yours}${atLeast(a, "yours") ? "+" : ""} waiting for a manager` : null;
}

/** For an admin: what no manager at work today may answer (Owl Council 4, K31); null when none is known (nothing read: the line above says so). */
export function truckingNobodyTitle(read: TruckingApprovalsRead): string | null {
  const a = read.approvals;
  if (!a || nothingRead(read) || a.nobody <= 0) return null;
  return `Trucking: nobody at work can approve ${a.nobody}${atLeast(a, "nobody") ? "+" : ""}`;
}
