/** The longest text the server searches for, in bytes: a letter with an accent takes two. */
export const SEARCH_MAX_BYTES = 200;

/** A text cut to what the server takes, never in the middle of a letter; a shorter one stays as it is. */
export function cutSearchText(text: string): string {
  const encoder = new TextEncoder();
  let bytes = 0;
  let end = 0;
  for (const letter of text) {
    bytes += encoder.encode(letter).length;
    if (bytes > SEARCH_MAX_BYTES) return text.slice(0, end);
    end += letter.length;
  }
  return text;
}

/**
 * What the search says when some kinds of records could not be asked, by name: without it a kind that failed
 * reads as one nothing was found in - or some part of a kind (its `notRead`). "" when all was looked through.
 */
export function notSearchedText(groups: readonly { label: string; isError: boolean; notRead?: string }[]): string {
  const failed = groups.flatMap((g) => (g.isError ? [g.label] : g.notRead ? [g.notRead] : []));
  return failed.length ? `Not searched: ${failed.join(", ")} — the search there failed, try again.` : "";
}
