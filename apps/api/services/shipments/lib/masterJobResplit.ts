// A house left a master job whose costs were split into shares (Test Council S1-Q4 (b)): the house
// gives up its share at once, but the houses that stayed keep their old shares until a person
// processes the split again - the box's cost is under-allocated meanwhile. The split is a person's
// decision, so the master job's people are asked to process it; the app does not re-split. Pure.

import { userByEmail, type CompanyUser } from "../../../lib/personPick";

// A person is kept by e-mail; an old value may carry a name after it ("a@b.cz — Name").
const personOf = (value: string) => value.split(" — ")[0]!.trim();

/** Whether the split's shares still on the master job's houses no longer match it: some are written, and processing it would change them. */
export const resplitNeeded = (split: { written: number; inSync: boolean }): boolean => split.written > 0 && !split.inSync;

/**
 * The line in the chat of the house that left, tagging the master job's Handled By and Holiday Cover
 * - never the one who took it off: the line stays in the chat for them too.
 */
export function resplitNotice(
  house: { jobNumber: string },
  masterJob: { mczNumber: string; personInCharge: string; holidayCover: string },
  users: readonly CompanyUser[],
  authorId: string,
): { message: string; tagged: CompanyUser[] } {
  const tagged: CompanyUser[] = [];
  for (const field of [masterJob.personInCharge, masterJob.holidayCover]) {
    const user = userByEmail(personOf(field ?? ""), [...users]);
    if (user && user.id !== authorId && !tagged.includes(user)) tagged.push(user);
  }
  const lines = [
    `${house.jobNumber || "This shipment"} left Master Job ${masterJob.mczNumber}, whose costs were split into shares. Its own share was taken off; the shipments still on the Master Job keep their old shares, so the box's cost is not all shared out.`,
    `Process the split again on ${masterJob.mczNumber}'s Costs Breakdown.`,
  ];
  if (tagged.length) lines.push(tagged.map((u) => `@${u.displayName || u.email}`).join(" "));
  return { message: lines.join("\n"), tagged };
}
