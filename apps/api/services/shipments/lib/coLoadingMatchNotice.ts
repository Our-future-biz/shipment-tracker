// The chat line that tells people at once that a party of a Co-Loading box matched in sanctions screening (Council Outlay
// 19, C6): one listed party holds the whole box. Pure.

import { userByEmail, type CompanyUser } from "../../../lib/personPick";

const personOf = (value: string) => value.split(" — ")[0]!.trim();
const START = "Sanctions screening: ";
const opening = (party: { name: string; state: string }) => `${START}${party.name} ${party.state === "match" ? "matched" : "is a possible match"}.`;

/** What is done next, by where the sailing stands. */
const nextStep = (stage: string): string =>
  stage === "open"
    ? "Do not load it before a manager has looked at it: one listed party holds the whole box."
    : stage === "closed"
      ? "The sailing is closed for cargo: a manager decides whether the box may leave with it."
      : "The box has left with it: a manager decides what is done now.";

/**
 * The line in the chat of a shipment that names the party, tagging the service's coordinators, the managers and the
 * shipment's Person in Charge - never the one who recorded the screening.
 */
export function matchNotice(
  shipment: { jobNumber: string; personInCharge: string },
  party: { name: string; state: string; roles: readonly string[] },
  sailing: { name: string; stage: string },
  users: readonly CompanyUser[],
  watching: readonly CompanyUser[],
  authorId: string,
): { message: string; tagged: CompanyUser[] } {
  const tagged: CompanyUser[] = [];
  const add = (user: CompanyUser | null | undefined) => {
    if (user && user.id !== authorId && !tagged.some((t) => t.id === user.id)) tagged.push(user);
  };
  add(userByEmail(personOf(shipment.personInCharge), [...users]));
  for (const user of watching) add(user);
  const handling = party.roles.length > 0 && party.roles.every((r) => r === "Handling agent");
  const lines = [
    opening(party),
    handling ? `It is the handling agent of Co-Loading sailing ${sailing.name}, which ${shipment.jobNumber || "this shipment"} is on.` : `It is the ${party.roles.join(", ")} of ${shipment.jobNumber || "this shipment"}, on Co-Loading sailing ${sailing.name}.`,
    nextStep(sailing.stage),
  ];
  if (tagged.length > 0) lines.push(tagged.map((u) => `@${u.displayName || u.email}`).join(" "));
  return { message: lines.join("\n"), tagged };
}

/** Whether this message told of this very finding already: the event of it comes at least once. */
export const tellsOfMatch = (message: string, party: { name: string; state: string }): boolean => message.startsWith(opening(party));
