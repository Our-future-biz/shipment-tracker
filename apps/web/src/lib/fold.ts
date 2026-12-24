// Text as a search compares it: letters without their diacritics (and the stroked ones, which
// decomposition leaves whole, as plain letters), in lower case - as the server's list search does
// (apps/api lib/db/textSearch.ts), which leaves the apostrophes as they are. "zelezny" then finds
// "Železný".
const MARKS = /[̀-ͯ]/g;
// A name written with a typographic apostrophe ("Côte d’Ivoire") is found by the keyboard's.
const APOSTROPHES = /[\u2018\u2019\u02bc\u0060\u00b4]/g;
const PLAIN = new Map(Array.from("đĐħĦıłŁøØŧŦ", (letter, at) => [letter, "ddhhilloott"[at]!]));

export function fold(text: string): string {
  const unmarked = text.normalize("NFD").replace(APOSTROPHES, "'").replace(MARKS, "");
  return Array.from(unmarked, (letter) => PLAIN.get(letter) ?? letter)
    .join("")
    .toLowerCase();
}

/** Whether `text` contains `query`, ignoring diacritics and case (and the spaces around the query). */
export const foldIncludes = (text: string, query: string): boolean => fold(text).includes(fold(query.trim()));

/** Whether `text` has every word of `query`, in any order, ignoring diacritics and case; an empty query is in every text. */
export function foldIncludesWords(text: string, query: string): boolean {
  const folded = fold(text);
  return fold(query).split(/\s+/).every((word) => folded.includes(word));
}
