// A sailing's vessel and dates beside a shipment's own, in words: what a copy would write and what it did. Shared by
// Co-Loading and a shipment's own page. Pure, so it is tested without React.

import { formatDate } from "@/lib/date";

/** One field the sailing has otherwise, as the server compares them (api lib/coLoadingSailing shipmentFactsDiff). */
export interface FactChange {
  field: string;
  label: string;
  old: string;
  next: string;
}

const DATE_FIELDS: ReadonlySet<string> = new Set(["estimatedDeparture", "closingDate", "estimatedArrival"]);

/** A copied value as it is shown: a date in the app's way, a text as it is, a dash for nothing. */
export const factShown = (field: string, value: string): string => (!value ? "—" : DATE_FIELDS.has(field) ? formatDate(value) || value : value);

/** What the sailing has otherwise, in words: "Vessel: MSC Old, the sailing's is MSC Anna", dates in the app's way. */
export const changeWords = (changes: readonly FactChange[]): string[] =>
  changes.map((c) => `${c.label}: ${c.old ? factShown(c.field, c.old) : "empty"}, the sailing's is ${factShown(c.field, c.next)}`);

/** What a copy did, in a sentence: "Copied to 3 shipments. 1 not changed: CZLCL… (why)". */
export function copyResultWords(result: { copied: number; refused: readonly { jobNumber: string; reason: string }[] }): string {
  const copied = result.copied === 0 ? "Nothing was copied." : `Copied to ${result.copied === 1 ? "1 shipment" : `${result.copied} shipments`}.`;
  if (result.refused.length === 0) return copied;
  return `${copied} ${result.refused.length} not changed: ${result.refused.map((r) => `${r.jobNumber} (${r.reason})`).join("; ")}`;
}

/** How many shipments just put on a sailing took its vessel and dates where they had none (Council Outlay 19, K1): for the message after it; "" for none. */
export const filledWords = (filled: number | undefined): string => (filled ? ` · empty vessel and dates filled in${filled === 1 ? "" : ` on ${filled}`}` : "");
