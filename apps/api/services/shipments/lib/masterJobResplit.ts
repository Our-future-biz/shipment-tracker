// A house left a master job whose costs were split into shares (Test Council S1-Q4 (b)): the house
// gives up its share at once, but the houses that stayed keep their old shares until a person
// processes the split again - the box's cost is under-allocated meanwhile. The split is a person's
// decision, so the master job's people are asked to process it; the app does not re-split. The same when a house on it is
// left out of its box (Short-shipped), which carries none of its costs, or is back in it (owner's decision, 31 Dec 2026). Pure.

import { userByEmail, type CompanyUser } from "../../../lib/personPick";

// A person is kept by e-mail; an old value may carry a name after it ("a@b.cz — Name").
const personOf = (value: string) => value.split(" — ")[0]!.trim();

/** Whether the split's shares still on the master job's houses no longer match it: some are written, and processing it would change them. */
export const resplitNeeded = (split: { written: number; inSync: boolean }): boolean => split.written > 0 && !split.inSync;

/** What happened to the house: it left the master job, it is on it but not in its box (Short-shipped), or it is in the box again. */
export type SplitMoved = "left" | "left_behind" | "back_in_box";

/** What a house that left still carries of the master job's costs, as its split reads. */
export interface SplitAfterLeaving {
  stillCarried?: { shipmentId: string }[];
  leftCarrying?: { shipmentId: string }[];
}

/** What became of the share of the house that left: a billed one keeps it, and one that could not be taken off waits for the split. */
function ownShare(houseId: string | undefined, split: SplitAfterLeaving | undefined): string {
  if (!split || !houseId) return "Its own share is taken off, unless it is billed";
  const carries = (list: { shipmentId: string }[] = []) => list.some((s) => s.shipmentId === houseId);
  if (carries(split.stillCarried)) return "It is billed, so it keeps its own share until its invoice is credited";
  if (carries(split.leftCarrying)) return "Its own share could not be taken off yet: processing the split takes it off";
  return "Its own share was taken off";
}

/**
 * The line in the chat of the house that left, tagging the master job's Handled By and Holiday Cover
 * - never the one who took it off: the line stays in the chat for them too. `split`: the master job's split as read
 * after the house left, which says what became of its share.
 */
export function resplitNotice(
  house: { id?: string; jobNumber: string },
  masterJob: { mczNumber: string; personInCharge: string; holidayCover: string },
  users: readonly CompanyUser[],
  authorId: string,
  split?: SplitAfterLeaving,
  what: SplitMoved = "left",
): { message: string; tagged: CompanyUser[] } {
  const tagged: CompanyUser[] = [];
  for (const field of [masterJob.personInCharge, masterJob.holidayCover]) {
    const user = userByEmail(personOf(field ?? ""), [...users]);
    if (user && user.id !== authorId && !tagged.includes(user)) tagged.push(user);
  }
  const name = house.jobNumber || "This shipment";
  const said: Record<SplitMoved, string> = {
    left: `${name} left Master Job ${masterJob.mczNumber}, whose costs were split into shares. ${ownShare(house.id, split)}; the shipments still on the Master Job keep their old shares, so the box's cost is not all shared out.`,
    left_behind: `${name} is Short-shipped: it did not go in the box of Master Job ${masterJob.mczNumber}, whose costs were split into shares. Only what sailed carries them, so its share goes to the others - unless it is billed, then it keeps it.`,
    back_in_box: `${name} is in the box of Master Job ${masterJob.mczNumber} again, whose costs were split into shares without it.`,
  };
  const lines = [
    said[what],
    `Process the split again on ${masterJob.mczNumber}'s Costs Breakdown.`,
  ];
  if (tagged.length) lines.push(tagged.map((u) => `@${u.displayName || u.email}`).join(" "));
  return { message: lines.join("\n"), tagged };
}
