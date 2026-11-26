// What goes with a move of shipments from one Co-Loading sailing to another - a roll (Owl Council 2,
// L4, T3, S1, S2). A move by itself changes only which box a shipment is in: the shipment kept the
// old vessel and dates, stayed on the old sailing's Master Job, and nobody in sales heard of it.
// Here: what the one who moves may ask for with it, what came of it in words, and the line that
// tells the shipment's people. Pure.

import { userByEmail, type CompanyUser } from "../../../lib/personPick";

/** What a move may take with it; each is asked for, never done unasked. */
export interface RollOptions {
  /** Write the new sailing's vessel, voyage, departure and cut-off to the shipments (Copy to shipments' own rules). */
  copyFacts: boolean;
  /** Take the shipments off the Master Job of the sailing they leave, where they are on it. */
  leaveMasterJob: boolean;
}

/** What came of a move and of what was asked with it. */
export interface RollOutcome {
  moved: number;
  /** The shipments the new sailing's facts were written to. */
  copied: number;
  /** The shipments taken off the old sailing's Master Job. */
  leftMasterJob: number;
  /** What could not be done or was left as it is, each a sentence for the one who moved them. */
  notes: string[];
}

// A person is kept by e-mail; an old value may carry a name after it ("a@b.cz — Name").
const personOf = (value: string) => value.split(" — ")[0]!.trim();

/**
 * The line in a moved shipment's chat, tagging its Person in Charge and its Sales Person (decision
 * D11) - never the one who moved it: they know. It says where the shipment went and why, and what
 * still shows the old sailing, so the customer is told the right thing.
 */
export function rolledNotice(
  shipment: { jobNumber: string; personInCharge: string; salesPerson: string },
  move: { from: string; to: string; reason: string },
  done: { copied: boolean; onOldMasterJob: boolean },
  users: readonly CompanyUser[],
  authorId: string,
): { message: string; tagged: CompanyUser[] } {
  const tagged: CompanyUser[] = [];
  for (const field of [shipment.personInCharge, shipment.salesPerson]) {
    const user = userByEmail(personOf(field), [...users]);
    if (user && user.id !== authorId && !tagged.includes(user)) tagged.push(user);
  }
  const lines = [`${shipment.jobNumber || "This shipment"} was moved from Co-Loading sailing ${move.from} to ${move.to}: ${move.reason}`];
  const stale = [done.copied ? "" : "its vessel and dates were not changed", done.onOldMasterJob ? `it is still on the Master Job of ${move.from}` : ""].filter(Boolean);
  lines.push(stale.length > 0 ? `Check before the customer is told: ${stale.join(", and ")}.` : "Its vessel and dates are the new sailing's. The customer is still to be told.");
  if (tagged.length) lines.push(tagged.map((u) => `@${u.displayName || u.email}`).join(" "));
  return { message: lines.join("\n"), tagged };
}

/**
 * Why this Actual Departure cannot be written with a stage, or null: it goes with "Departed" only,
 * is a day (YYYY-MM-DD), and is not after `today` - a sailing has not left on a day still to come.
 */
export function actualDepartureRefusal(stage: string, actualDeparture: string, today: string): string | null {
  if (stage !== "departed") return "The actual departure is written when the sailing is set to Departed.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(actualDeparture) || Number.isNaN(Date.parse(`${actualDeparture}T00:00:00Z`))) return "The actual departure is not a date.";
  if (actualDeparture > today) return "The actual departure cannot be after today.";
  return null;
}

/** What came of writing a sailing's Actual Departure to its Master Job and its loaded shipments. */
export interface AtdOutcome {
  /** The shipments that carry the ATD now: written to each, or through the sailing's Master Job. */
  written: number;
  /** What was not written, each a sentence. */
  notes: string[];
}

/** A count of shipments in words. */
export const shipmentsWords = (n: number) => (n === 1 ? "1 shipment" : `${n} shipments`);
