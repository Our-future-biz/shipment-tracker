// The chat line that tells people a cargo change took a Co-Loading box over its limit (Council
// Outlay 14, C4, D11). Apart from the rules (lib/coLoadingCargoChange) because it reads the company's
// users. Pure.

import { userByEmail, type CompanyUser } from "../../../lib/personPick";
import { overWords, sinceLinkedWords, type CargoNow, type Meter } from "./coLoadingCargoChange";

// A person is kept by e-mail; an old value may carry a name after it ("a@b.cz — Name").
const personOf = (value: string) => value.split(" — ")[0]!.trim();

/**
 * The line in the changed shipment's chat when its cargo takes its sailing's box over the limit,
 * tagging the shipment's Person in Charge and Holiday Cover and whoever made the sailing (D11) -
 * never the one who made the change: they know. Built from what is stored, never from a browser.
 */
export function boxOverNotice(
  shipment: { jobNumber: string; personInCharge: string; holidayCover: string },
  sailing: { name: string; createdById: string | null },
  users: readonly CompanyUser[],
  box: { volume: Meter; weight: Meter },
  cargo: { now: CargoNow; change: CargoNow | null },
  authorId: string,
): { message: string; tagged: CompanyUser[] } {
  const tagged: CompanyUser[] = [];
  const add = (user: CompanyUser | null | undefined) => {
    if (user && user.id !== authorId && !tagged.includes(user)) tagged.push(user);
  };
  for (const field of [shipment.personInCharge, shipment.holidayCover]) add(userByEmail(personOf(field), [...users]));
  add(users.find((u) => u.id === sailing.createdById));
  const n = (v: number, decimals: number) => v.toLocaleString("en-US", { maximumFractionDigits: decimals });
  const change = sinceLinkedWords(cargo.change);
  const lines = [
    `Co-Loading sailing ${sailing.name} is now over its limit: ${overWords(box)}.`,
    `${shipment.jobNumber || "This shipment"} counts ${n(cargo.now.weightKg, 0)} kg · ${n(cargo.now.volumeCbm, 2)} cbm in the box${change ? ` (${change})` : ""}.`,
  ];
  if (tagged.length) lines.push(tagged.map((u) => `@${u.displayName || u.email}`).join(" "));
  return { message: lines.join("\n"), tagged };
}

/** What is still to be done about dangerous goods declared after linking, by where the sailing stands (Test Council S1-11). */
const DANGEROUS_STEP: Record<"open" | "closed" | "left", string> = {
  open: "Check that the box and the service take it, and that its dangerous goods declaration is in hand, before the sailing is closed for cargo.",
  closed: "The sailing is closed for cargo: check that the box and the service take it, and that its dangerous goods declaration is in hand, before the box is stuffed.",
  left: "The box has sailed with dangerous goods it was not declared with: tell the carrier and the manager now.",
};

/**
 * The line in a shipment's chat when it turns dangerous goods after it was linked to a sailing (Owl
 * Council 2, C10): whoever packs the box answers for what is in it, and the box was planned without
 * it. Tags the same people as a box over its limit - the shipment's Person in Charge and Holiday
 * Cover and whoever made the sailing, never the one who made the change. Worded by the sailing's
 * stage: there is no "before it is closed" for a box already closed or on the water, and once it has
 * sailed the company's managers are tagged too (Test Council S1-11). `completed`: the second message,
 * once a half-filled line has its UN number and class (lib/coLoadingDangerousDetails, which reads both lines back).
 */
export function dangerousSinceLinkedNotice(
  shipment: { jobNumber: string; personInCharge: string; holidayCover: string },
  sailing: { name: string; createdById: string | null; stage?: string },
  users: readonly CompanyUser[],
  adr: readonly string[],
  authorId: string,
  managers: readonly CompanyUser[] = [],
  completed = false,
): { message: string; tagged: CompanyUser[] } {
  const tagged: CompanyUser[] = [];
  const add = (user: CompanyUser | null | undefined) => {
    if (user && user.id !== authorId && !tagged.some((t) => t.id === user.id)) tagged.push(user);
  };
  for (const field of [shipment.personInCharge, shipment.holidayCover]) add(userByEmail(personOf(field), [...users]));
  add(users.find((u) => u.id === sailing.createdById));
  const stage = sailing.stage === "departed" || sailing.stage === "arrived" || sailing.stage === "devanned" ? "left" : sailing.stage === "closed" ? "closed" : "open";
  if (stage === "left") for (const manager of managers) add(manager);
  const lines = [
    completed
      ? `${shipment.jobNumber || "This shipment"}: the details of its dangerous goods (${adr.join(", ")}) are filled in now. It is on Co-Loading sailing ${sailing.name}.`
      : `${shipment.jobNumber || "This shipment"} is now dangerous goods${adr.length ? ` (${adr.join(", ")})` : ""}. It was not when it was linked to Co-Loading sailing ${sailing.name}.`,
    DANGEROUS_STEP[stage],
  ];
  if (tagged.length) lines.push(tagged.map((u) => `@${u.displayName || u.email}`).join(" "));
  return { message: lines.join("\n"), tagged };
}
