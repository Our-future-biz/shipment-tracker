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
