import { LINK_AT_ONCE_MAX } from "./sailings";

// A list of what a handling agent asks us for: searched once it is long, and answered several at once. Pure.

/** From how many on a list has a search: fewer are seen at a glance. */
export const SEARCH_FROM = 8;

const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

/** The rows that hold every word looked for, in any order, whatever the case and accents. */
export function matching<T>(rows: readonly T[], search: string, words: (row: T) => readonly (string | null | undefined)[]): readonly T[] {
  const wanted = plain(search).split(/\s+/).filter(Boolean);
  if (wanted.length === 0) return rows;
  return rows.filter((row) => {
    const text = plain(words(row).filter(Boolean).join(" "));
    return wanted.every((w) => text.includes(w));
  });
}

/** The ticks once all that is shown is ticked - the first ones, up to what is answered at once - or none of it is. What the search hides keeps its tick. */
export function ticksAfterAll(ticked: readonly string[], shown: readonly { id: string }[], on: boolean): string[] {
  const hidden = ticked.filter((id) => !shown.some((r) => r.id === id));
  return on ? [...hidden, ...shown.slice(0, LINK_AT_ONCE_MAX).map((r) => r.id)] : hidden;
}

/** "booking", "5 bookings" */
export const counted = (n: number, [one, many]: readonly [string, string]): string => (n === 1 ? one : `${n} ${many}`);
