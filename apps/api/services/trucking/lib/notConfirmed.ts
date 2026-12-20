import { pickupPresses, pickupWhen, type RoadDay } from "../../../lib/roadWork";
import { EXPRESS_NOT_CONFIRMED_FROM } from "./managersLimits";

// When a transport order the haulier has not confirmed is chased (Owl Council 3, R3 · M7): one rule for the consignment's
// URGENT signal (lib/consignmentSignals) and the bell (lib/truckingBell), so the Cockpit and the bell never disagree. Pure.

/** An Express booking (its service level EXP_…). */
export const isExpress = (serviceLevel: string | null | undefined): boolean => !!serviceLevel?.startsWith("EXP_");

/**
 * Whether the order is to be chased now: from 14:00 the working day before the pick-up, an Express one from 12:00 (there
 * is no day to lose); on a day off the next working day's pick-ups all day.
 */
export function notConfirmedPresses(pickupDate: string, express: boolean, day: RoadDay): boolean {
  const expressPresses = express && pickupWhen(pickupDate, day) === "next" && (day.workingDay === false || day.minutes >= EXPRESS_NOT_CONFIRMED_FROM);
  return expressPresses || pickupPresses(pickupDate, day);
}
