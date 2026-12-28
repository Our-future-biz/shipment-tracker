import { and, sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

// How typed text is compared with stored text when a list is searched (quotes, shipments,
// customers). ONE definition for both sides: the words the user typed are folded here, the stored
// text by SQL (foldSql) - with the constants of this file as its parameters - so the two cannot
// drift apart. Folded means: letters without their diacritics, in lower case. "sanghaj" then finds
// "Šanghaj", "zelezny" finds "Železný".

/**
 * The accents canonical decomposition (NFD) splits off a letter, as a character class that a
 * JavaScript RegExp and a Postgres regular expression read the same way.
 */
export const COMBINING_MARKS = "[\u0300-\u036f]";

/**
 * The letters with a stroke, which decomposition leaves whole, and the plain letter each one
 * becomes: the from and to of SQL translate(), character by character.
 */
export const FOLD_FROM = "đĐħĦıłŁøØŧŦ";
export const FOLD_TO = "ddhhilloott";

/**
 * The lower-case Greek sigma as it is written at the end of a word, and everywhere else. Lower
 * case alone does not settle which of the two a capital Σ becomes: JavaScript writes ς at the end
 * of a word, Postgres lower() σ everywhere or, with an ICU locale, ς as well - and stored text
 * holds either. Both sides therefore end by writing every ς as σ.
 */
export const FINAL_SIGMA = "ς";
export const SIGMA = "σ";

const MARKS = new RegExp(COMBINING_MARKS, "g");
const PLAIN = new Map(Array.from(FOLD_FROM, (letter, at) => [letter, FOLD_TO[at]]));

/**
 * A text as it is compared: without diacritics, in lower case. The same steps in the same order
 * as the SQL (foldSql). Lower case comes after the diacritics: by then every such
 * letter is plain ASCII, and how far lower() reaches beyond ASCII depends on the locale of the
 * database. The sigma comes last, because it is lower case that writes it two ways.
 */
export function foldDiacritics(text: string): string {
  const unmarked = text.normalize("NFD").replace(MARKS, "");
  return Array.from(unmarked, (letter) => PLAIN.get(letter) ?? letter)
    .join("")
    .toLowerCase()
    .replaceAll(FINAL_SIGMA, SIGMA);
}

/**
 * A text as part of a LIKE pattern that matches it literally: % and _ would stand for any text
 * and any character. The backslash is the escape character LIKE has unless told otherwise.
 */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, "\\$&");
}

// What one search may cost the database is bounded here, whatever a list's endpoint lets through (each word is one
// more LIKE over a row's whole text): no more words than this, none longer than this, and no more characters in all
// than this. As many words as a search of 200 characters can hold, so none of them is left out unsaid (mock test
// MJ30-2798). A word typed twice is looked for once.
const MAX_TOKENS = 100;
const MAX_TOKEN_LENGTH = 50;
const MAX_SEARCH_CHARACTERS = 200;

/**
 * The words of a search text, as the list query looks for them: folded and escaped for LIKE.
 * Every one of them has to occur somewhere in a quote's searched text.
 */
export function searchTokens(text: string): string[] {
  const words: string[] = [];
  let characters = 0;
  for (const typed of [...new Set(foldDiacritics(text).split(/\s+/).filter(Boolean))].slice(0, MAX_TOKENS)) {
    // Cut by character, and before escaping: a pattern must not end in half an escape.
    const word = Array.from(typed).slice(0, MAX_TOKEN_LENGTH);
    characters += word.length;
    if (characters > MAX_SEARCH_CHARACTERS) break;
    words.push(escapeLike(word.join("")));
  }
  return words;
}

/** `text` folded in SQL exactly as foldDiacritics folds a JavaScript string (the same steps and constants). */
export const foldSql = (text: SQL): SQL =>
  sql`replace(lower(translate(regexp_replace(normalize(${text}, NFD), ${COMBINING_MARKS}, '', 'g'), ${FOLD_FROM}, ${FOLD_TO})), ${FINAL_SIGMA}, ${SIGMA})`;

/**
 * Whether `text` folded holds `word` (as searchTokens gives it): the same answer as `foldSql(text) LIKE '%word%'`, many
 * times cheaper on long tables of rows. Folding writes every row anew; a word of ASCII characters is instead looked
 * for in the text as it is stored, each letter in every way that folds to it, with any accents written after it.
 */
export const foldedHolds = (text: SQL, word: string): SQL => {
  const pattern = storedPattern(word.replace(/\\([\\%_])/g, "$1"));
  return pattern === undefined ? sql`${foldSql(text)} LIKE ${`%${word}%`}` : sql`${text} ~ ${pattern}`;
};

// The characters that fold to an ASCII one, by that one. Beyond U+2FFF there is none, and none folds to an ASCII
// character and something more (textSearch.test.ts goes through all of Unicode).
let writings: Map<string, string> | undefined;
export const LAST_WRITING = 0x2fff;
function writingsOf(ascii: string): string {
  if (!writings) {
    writings = new Map();
    for (let code = 1; code <= LAST_WRITING; code++) {
      const letter = String.fromCharCode(code);
      const folded = foldDiacritics(letter);
      if (/^[\x01-\x7f]$/.test(folded)) writings.set(folded, (writings.get(folded) ?? "") + letter);
    }
  }
  return writings.get(ascii) ?? ascii;
}

/** The regular expression of a folded ASCII word as it may be stored; undefined for a word with any other character. */
export function storedPattern(word: string): string | undefined {
  if (!/^[\x21-\x7e]+$/.test(word)) return undefined;
  return Array.from(word, (c) => {
    const written = writingsOf(c);
    return written.length > 1 ? `[${written}]` : /[0-9]/.test(c) ? c : `\\${c}`;
  }).join(`${COMBINING_MARKS}*`);
}

// Postgres takes at most 100 arguments in one function call, and concat_ws spends one of them on
// its separator. A grid that shows most of its columns searches in more than that, so the columns
// are joined in groups and the groups joined again.
const MAX_JOINED = 90;

/** `columns` as one text, separated by spaces, however many there are (see MAX_JOINED). */
export function joinedText(columns: (PgColumn | SQL)[]): SQL {
  if (columns.length <= MAX_JOINED) return sql`concat_ws(' ', ${sql.join(columns, sql`, `)})`;
  const groups: SQL[] = [];
  for (let at = 0; at < columns.length; at += MAX_JOINED) groups.push(joinedText(columns.slice(at, at + MAX_JOINED)));
  return joinedText(groups);
}

/**
 * Rows whose `columns`, joined and folded, contain every word of `search` (see searchTokens),
 * ignoring diacritics and case; % and _ typed by the user are literal. Undefined for no words.
 * A column can also be an SQL expression (e.g. a value of a related table). `orWord` may give a
 * second way for a word (as searchTokens gives it) to match, e.g. a reference found by its number
 * whatever its letters; a word it gives nothing for has to be in the text.
 */
export function containsAllWords(columns: (PgColumn | SQL)[], search: string, orWord?: (word: string) => SQL | undefined): SQL | undefined {
  const words = searchTokens(search);
  if (!words.length) return undefined;
  const text = foldSql(joinedText(columns));
  return and(
    ...words.map((word) => {
      const contains = sql`${text} LIKE ${`%${word}%`}`;
      const other = orWord?.(word);
      return other ? sql`(${contains} OR ${other})` : contains;
    }),
  );
}
