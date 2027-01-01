// A sailing that will not sail (Council Outlay 19, K14): a manager cancels it, its shipments go to another sailing of the
// service or to the waiting list with one reason, and it stays in the record, off the board, the schedule and the quotes. Pure.

import type { CompanyUser } from "../../../lib/personPick";
import { bookingsWaitRefusal, SAILING_STAGE_LABEL, isSailingStage, stageHasLeft } from "./coLoadingSailing";

export const CANCEL_REASON_MAX = 280;
/** What its shipments' move to another sailing keeps as the reason. */
export const movedByCancel = (reason: string): string => `Sailing cancelled: ${reason.trim()}`;
/** How many of a service's cancelled sailings are listed, the last one first. */
export const CANCELLED_SHOWN = 50;
/** How long a cancelled sailing with customers still to tell is named on the board. */
export const CANCELLED_ON_BOARD_DAYS = 60;

/** Why a sailing cannot be cancelled, or null: managers and admins, before it has left, with a reason, and no booking of its agent unanswered. */
export function cancelRefusal(sailing: { stage: string; waitingBookings: number }, reason: string, mayCancel: boolean): { denied: string } | { refused: string } | null {
  if (!mayCancel) return { denied: "Only managers and admins cancel a sailing." };
  if (stageHasLeft(sailing.stage)) return { refused: `This sailing is set to ${isSailingStage(sailing.stage) ? SAILING_STAGE_LABEL[sailing.stage] : sailing.stage}: one that has left is not cancelled.` };
  const why = reason.trim();
  if (!why) return { refused: "Say why the sailing is cancelled." };
  if (why.length > CANCEL_REASON_MAX) return { refused: `The reason can be at most ${CANCEL_REASON_MAX} characters.` };
  const waits = bookingsWaitRefusal("This sailing", sailing.waitingBookings);
  return waits ? { refused: waits } : null;
}

/** The line in the chat of a shipment whose sailing was cancelled and that waits for another one. */
export function cancelledNotice(shipment: { jobNumber: string }, sailing: string, reason: string, tagged: readonly CompanyUser[]): string {
  return [
    `Co-Loading sailing ${sailing} was cancelled: ${reason}`,
    `${shipment.jobNumber || "This shipment"} is on the waiting list: put it on another sailing. The customer is still to be told.`,
    ...(tagged.length > 0 ? [tagged.map((u) => `@${u.displayName || u.email}`).join(" ")] : []),
  ].join("\n");
}
