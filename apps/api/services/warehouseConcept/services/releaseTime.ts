// The real time of a WH release (Owl Council 2, W11): a release stamped the next morning carried the
// stamp's moment - a storage day too many, and a wrong released date on the shipment. A manager sets
// the time the truck really left: earlier than the stamp, at most 24 hours earlier, not before the
// cargo was there to release, with a reason. Pure, so it is tested without the database.

export const RELEASE_TIME_WINDOW_HOURS = 24;
export const RELEASE_TIME_REASON_MIN = 5;
export const RELEASE_TIME_EVENT = "releaseTimeSet";

const HOUR = 3_600_000;

export interface ReleaseTimeContext {
  isManager: boolean;
  /** The WH release as stored now; null when not released. */
  released: Date | null;
  /** The moment the release was stamped (its History line): the 24 hours count back from it. */
  stampedAt: Date | null;
  /** The time asked for; null when it is no time. */
  wanted: Date | null;
  /** What the release cannot come before: the pick-up truck's gate-in, the cargo's receipt. */
  notBefore: (Date | null | undefined)[];
  reason: string;
}

/** Why the real release time is not set to `wanted`, or null. */
export function releaseTimeRefusal(c: ReleaseTimeContext): { denied: string } | { refused: string } | null {
  if (!c.isManager) return { denied: "Only a manager sets the real time of a WH release" };
  if (!c.released) return { refused: "The cargo is not released yet — there is no release time to set" };
  if (!c.wanted || Number.isNaN(c.wanted.getTime())) return { refused: "Give the time the truck really left" };
  const anchor = c.stampedAt ?? c.released;
  if (c.wanted.getTime() >= anchor.getTime()) return { refused: "The real time is earlier than the stamp — a release is never set later than it was stamped" };
  if (anchor.getTime() - c.wanted.getTime() > RELEASE_TIME_WINDOW_HOURS * HOUR) {
    return { refused: `The real time is at most ${RELEASE_TIME_WINDOW_HOURS} hours before the stamp — for more, void the release and stamp it again` };
  }
  if (c.wanted.getTime() === c.released.getTime()) return { refused: "That is the release time already" };
  if (c.notBefore.some((d) => !!d && c.wanted!.getTime() < d.getTime())) return { refused: "The release cannot be before the truck's gate-in or the cargo's receipt" };
  if (c.reason.trim().length < RELEASE_TIME_REASON_MIN) return { refused: `Give a reason (at least ${RELEASE_TIME_REASON_MIN} characters)` };
  return null;
}

/**
 * Whether the shipment is told the new released day: the day changed, and the stamp's day is the gate's on the
 * shipment - sent already, or still waiting to be sent (`gateDays`: both). A row waiting behind an older update of
 * its shipment had no try yet, so the new day was not queued and the old one went out (Test Council S3-11). Not
 * when Shipments released the job first: then no day of the gate's was sent, and none goes now.
 */
export const releaseDayGoesToShipment = (dayChanged: boolean, stampDay: string, gateDays: readonly string[]): boolean => dayChanged && gateDays.includes(stampDay);
