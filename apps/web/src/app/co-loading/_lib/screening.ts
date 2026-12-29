import type { interfaces } from "@/lib/api/client";
import { SCREENING_RESULT_LABEL } from "../../customers/_lib/screening";

// The sailing's Sanctions screening card (Owl Council 2, C9; Test Council S2-Q3, S2-15; Review money M2; Review 2,
// R2-M1), in words: a company is screened on its page in the Customer Database, a party typed by hand on a shipment
// here, for the sailing's shipments that type it. Pure, so it is tested without React.

export type ScreenedParty = interfaces.ScreenedParty;

/** A party typed by hand on the shipment, not picked from the Customer Database: it has no page there, so it is screened on the card. */
export const isTypedParty = (party: Pick<ScreenedParty, "customerId">): boolean => party.customerId === null;

/**
 * How the card shows the last read: "read" as it stands; "stale" - a refresh failed, so the last table stays and that is
 * said; "unread" - never read, or the Customer Database did not answer, which is not "all clear" (Test Council S2-15). A
 * failed refresh of a sailing with no party last time is unread too: there is no table to keep.
 */
export function screeningView(screening: Pick<interfaces.SailingScreening, "read" | "parties"> | null, isError: boolean): "read" | "stale" | "unread" {
  if (!screening?.read) return "unread";
  if (!isError) return "read";
  return screening.parties.length > 0 ? "stale" : "unread";
}

/** Unread because the app's own read failed, not because the Customer Database did not answer: said so, with a way to try again. */
export const ownReadFailed = (screening: Pick<interfaces.SailingScreening, "read"> | null, isError: boolean): boolean => isError && screening?.read !== false;

/** The header's marks: a first read that failed says "could not be read" there too, never nothing, which would look like no match. */
export const screeningForMarks = <S extends { unscreened: number; hits: number; read?: boolean }>(screening: S | null, isError: boolean): S | { unscreened: number; hits: number; read: boolean } | null =>
  screening ?? (isError ? { unscreened: 0, hits: 0, read: false } : null);

/**
 * The matches known while the Customer Database could not be read (Test Council S2-15): the names typed by hand that
 * matched in a screening recorded here, named with their shipments. Null when there is none.
 */
export const unreadMatchesWords = (known: readonly Pick<ScreenedParty, "name" | "jobNumbers">[]): string | null =>
  known.length > 0 ? `Matched all the same, screened as a name typed by hand: ${known.map((p) => `${p.name} (${p.jobNumbers.join(", ")})`).join("; ")}.` : null;

/**
 * What a typed party's row says of the screening its state is read from (Review money M2): a Customer Database company
 * of the same name, or that had it before a rename, that matched - to link to its page, where its lists and note are - or the screening recorded for the
 * name, with the shipment it was recorded on when that is not one of this sailing's. Both null while there is none.
 */
export function typedRecordWords(party: Pick<ScreenedParty, "jobNumbers" | "recorded">): { company: { id: string; name: string; text: string } | null; line: string | null } {
  const last = party.recorded ?? null;
  if (!last) return { company: null, line: null };
  if (last.company) {
    const { id, name, formerly } = last.company;
    return { company: { id, name, text: `${SCREENING_RESULT_LABEL[last.result]} in the Customer Database as${formerly ? " an earlier name of" : ""}` }, line: null };
  }
  const elsewhere = last.recordedOn && !party.jobNumbers.includes(last.recordedOn) ? last.recordedOn : null;
  return {
    company: null,
    line: `${SCREENING_RESULT_LABEL[last.result]} against ${last.lists || "lists not named"}${last.note ? ` · ${last.note}` : ""} · ${last.by || "—"}${elsewhere ? ` · recorded on ${elsewhere}` : ""}`,
  };
}

/**
 * What the dialog says of the screening of a typed party: kept with the sailing's shipments that type it; a match counts
 * wherever the name is typed (Review money M2), a clear after a match only for these shipments (Review 2, R2-M1); and
 * the company of the same name that matched when that is what it stands on.
 */
export function typedScreeningSubtitle(party: Pick<ScreenedParty, "jobNumbers" | "recorded"> | null): string {
  if (!party) return "";
  const company = party.recorded?.company;
  const these = party.jobNumbers.length > 1 ? "these shipments" : "this shipment";
  return [
    `Typed by hand on ${party.jobNumbers.join(", ")}: the screening is kept with ${party.jobNumbers.length > 1 ? "each of these shipments" : "the shipment"}. A match counts wherever this name is typed by hand; a clear after a match counts for ${these} only.`,
    company ? `${company.name} in the Customer Database ${company.formerly ? "had this name before" : "reads as this name"} and its screening found ${party.recorded?.result === "match" ? "a match" : "a possible match"}.` : "",
    "The app checks no list: record what you found, with your name and the time.",
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * The screening dialog of a typed party: judged on the screening its row stands on (`current` - after a match, a clear
 * is a manager's; a company's match counts too), opening on that screening's lists. Null while no party is picked.
 */
export function typedScreeningDialog(party: ScreenedParty | null): { title: string; subtitle: string; current: string; lists: string | undefined } | null {
  if (!party) return null;
  return { title: `Record a screening of ${party.name}`, subtitle: typedScreeningSubtitle(party), current: party.recorded?.result ?? "", lists: party.recorded?.lists };
}

/** What recording a typed party's screening sends: the name as typed on the shipments - the server keeps it with each of them. */
export const typedScreeningRequest = <P extends { result: string; lists: string; note?: string }>(party: Pick<ScreenedParty, "name">, params: P): P & { name: string } => ({
  ...params,
  name: party.name,
});
