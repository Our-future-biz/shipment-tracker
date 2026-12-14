// The quote search's folding and words are the shared list search of lib/db/textSearch.ts.
export { COMBINING_MARKS, escapeLike, FINAL_SIGMA, foldDiacritics, FOLD_FROM, FOLD_TO, searchTokens, SIGMA } from "../../../lib/db/textSearch";

/** A search word as searchTokens made it, without its LIKE escapes: what another service is asked for. */
export function unescapeLike(word: string): string {
  return word.replace(/\\([\\%_])/g, "$1");
}

/**
 * Whether a search word can be part of a shipment's job number, so the shipments naming a quote are
 * worth asking about (SAL#4): job numbers carry digits (CZAIR00000114), and a word of at least 3
 * characters keeps a lone "1" from asking for every shipment.
 */
export function isJobNumberWord(word: string): boolean {
  return /\d/.test(word) && Array.from(unescapeLike(word)).length >= 3;
}
