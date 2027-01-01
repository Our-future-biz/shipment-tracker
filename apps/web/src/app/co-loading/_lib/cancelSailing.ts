// Cancelling a sailing that will not sail (Council Outlay 19, K14): who may, what is still missing, and what it did. Pure.

import type { interfaces } from "@/lib/api/client";
import { stageHasLeft } from "./sailings";

export const CANCEL_REASON_MAX = 280;

/** Managers and admins, before it has left, while its service is open. The server judges the same. */
export const mayCancel = (sailing: { stage?: string | null; cancellation?: unknown }, service: { closedAt?: string | null } | null | undefined, isManager: boolean): boolean => isManager && !!service && !service.closedAt && !stageHasLeft(sailing) && !sailing.cancellation;

/** What keeps the dialog from being sent, or null. `moves`: its shipments are to go to another sailing. */
export function cancelMissing(asked: { moves: boolean; to: string | null; reason: string }): string | null {
  if (asked.moves && !asked.to) return "Pick the sailing its shipments go to, or send them to the waiting list.";
  return asked.reason.trim() ? null : "Say why the sailing is cancelled.";
}

const shipments = (n: number) => (n === 1 ? "1 shipment" : `${n} shipments`);

/** "WEEK 51 cancelled: 3 shipments moved to WEEK 52, 1 shipment sent to the waiting list". */
export function cancelDoneWords(name: string, done: Pick<interfaces.SailingCancelResult, "moved" | "waiting">, to: string): string {
  const parts = [done.moved > 0 && `${shipments(done.moved)} moved to ${to || "the other sailing"}`, done.waiting > 0 && `${shipments(done.waiting)} sent to the waiting list`].filter(Boolean);
  return `${name} cancelled${parts.length ? `: ${parts.join(", ")}` : ""}`;
}
