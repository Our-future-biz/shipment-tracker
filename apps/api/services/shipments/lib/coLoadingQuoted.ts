// A Sea LCL quote that names its sailing, and the shipment made from it (Council Outlay 19, S6): it goes on that sailing
// while the sailing takes cargo and has the room; else on the waiting list, with why. Pure.

import type { BoxUtilization } from "../interfaces/interfaces";
import { isUuid } from "../../../lib/uuid";
import type { CompanyUser } from "../../../lib/personPick";
import { closedByCutoff, sailingLate, stageHasLeft, type Moment } from "./coLoadingSailing";
import { quoteCoLoadingServiceId } from "./coLoadingService";

const NAME_MAX = 150;

/** The sailing a quote was made for: only one of the Co-Loading service it names (one picked before another service was is none). `name` as the quote has it. */
export function quotedSailingOf(quoteData: unknown): { id: string; serviceId: string; name: string } | null {
  const serviceId = quoteCoLoadingServiceId(quoteData);
  if (!serviceId) return null;
  const s = (quoteData as Record<string, unknown>).coLoadingSailing;
  if (!s || typeof s !== "object" || Array.isArray(s)) return null;
  const { id, serviceId: of, name } = s as Record<string, unknown>;
  if (typeof id !== "string" || !isUuid(id) || typeof of !== "string" || of.toLowerCase() !== serviceId) return null;
  return { id: id.toLowerCase(), serviceId, name: (typeof name === "string" ? name.trim().slice(0, NAME_MAX) : "") || "its sailing" };
}

/** Why nothing goes on this sailing by itself any more, or null: it is not open, or a day of it has passed. */
export function quotedClosed(s: { stage: string; cutoffDate: string | null; cutoffTime?: string; departureDate: string | null }, now: Moment): string | null {
  if (stageHasLeft(s.stage)) return "it has left";
  if (s.stage !== "open") return "it is closed for cargo";
  if (closedByCutoff(s, now)) return "its cut-off has passed";
  return sailingLate(s, now.day) ? "its departure date has passed" : null;
}

const n = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 2 });

/**
 * Why this cargo is not put in the box by itself, or null: a figure it lacks (the room cannot be checked), or more than
 * the room left to the box's planning limits. A box whose capacity is not known is not held.
 */
export function quotedNoRoom(box: Pick<BoxUtilization, "volume" | "weight">, cargo: { volumeCbm: number; weightKg: number }): string | null {
  const missing = [cargo.weightKg > 0 ? "" : "weight", cargo.volumeCbm > 0 ? "" : "volume"].filter(Boolean);
  if (missing.length > 0) return `the shipment has no ${missing.join(" and no ")}, so the room could not be checked`;
  const over = [
    box.volume && cargo.volumeCbm > box.volume.free + 1e-6 ? `${n(cargo.volumeCbm)} cbm for ${n(Math.max(0, box.volume.free))} cbm of room` : "",
    box.weight && cargo.weightKg > box.weight.free + 1e-6 ? `${n(cargo.weightKg)} kg for ${n(Math.max(0, box.weight.free))} kg of room` : "",
  ].filter(Boolean);
  return over.length > 0 ? `it does not fit: ${over.join(" and ")}` : null;
}

/** What the waiting list says of it. */
export const quotedNote = (sailing: string, why: string): string => `Quoted for ${sailing}, not put on it: ${why}.`;

/** The line in the shipment's chat, tagging the service's coordinators - the managers where none is named. */
export function quotedNotice(jobNumber: string, quoteNumber: string, note: string, coordinators: readonly CompanyUser[], managers: readonly CompanyUser[], authorId: string): { message: string; tagged: CompanyUser[] } {
  // A coordinator who made the shipment knows; then nobody else is rung for it.
  const tagged = (coordinators.length > 0 ? coordinators : managers).filter((u) => u.id !== authorId);
  const lines = [note, `${jobNumber || "The shipment"} (${quoteNumber}) is on the waiting list: put it on a sailing, and tell the customer if it is another one.`];
  if (tagged.length > 0) lines.push(tagged.map((u) => `@${u.displayName || u.email}`).join(" "));
  return { message: lines.join("\n"), tagged };
}
