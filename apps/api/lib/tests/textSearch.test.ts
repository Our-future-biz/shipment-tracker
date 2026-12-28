import { describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { LAST_WRITING, foldDiacritics, foldedHolds, searchTokens, storedPattern } from "../db/textSearch";

// A word looked for in a text as it is stored must be found exactly where it is in the folded text.
// (Postgres itself is asked in services/shipments/tests/db/shownSearch.)
describe("storedPattern", () => {
  const holds = (text: string, word: string) => new RegExp(storedPattern(word)!).test(text);

  it("finds the word where the folded text holds it, however it is written", () => {
    const texts = ["Šicí stroje", "s\u030cic\u030ci\u0301 STROJE", "ŁÓDŹ", "İstanbul", "\u212Aabel", "\u226E5", "100% [a](b)* a.c ^x$ c\\d a_b", "ΣΑΣ"];
    const words = ["sici", "stroj", "lodz", "istanbul", "kabel", "<5", "100%", "[a]", "(b)*", "a.c", "a_c", "^x$", "c\\d", "a_b", "s", "%"];
    for (const text of texts) for (const word of words) expect(holds(text, word), `${word} in ${text}`).toBe(foldDiacritics(text).includes(word));
  });

  it("knows every letter of Unicode that folds to an ASCII one, and none folds to one and something more", () => {
    for (let code = 0x80; code < 0x110000; code++) {
      if (code >= 0xd800 && code < 0xe000) continue;
      const letter = String.fromCodePoint(code);
      const folded = foldDiacritics(letter);
      if (!/[\x01-\x7f]/.test(folded)) continue;
      if (folded.length !== 1 || code > LAST_WRITING || !holds(letter, folded)) throw new Error(`U+${code.toString(16)} folds to ${JSON.stringify(folded)}`);
    }
  });

  it("leaves a word with any other character to the folded text", () => {
    expect(storedPattern("σασ")).toBeUndefined();
    const text = new PgDialect().sqlToQuery(foldedHolds(sql`t`, "σασ"));
    expect(text.sql).toContain("normalize(t, NFD)");
    expect(text.params.at(-1)).toBe("%σασ%");
  });

  it("takes a word as searchTokens gives it: its escapes are LIKE's, not the word's", () => {
    const [word] = searchTokens("50%_\\");
    expect(new PgDialect().sqlToQuery(foldedHolds(sql`t`, word!)).params).toEqual([storedPattern("50%_\\")]);
  });
});

describe("searchTokens", () => {
  // Review of system-30: a list whose search field takes any length made a LIKE over the whole text of each row
  // for every word of a long text. The bound is here, whatever the endpoint lets through.
  it("looks for no more words than a search of 200 characters can hold, whatever the text", () => {
    const words = Array.from({ length: 150 }, (_, n) => `word${String(n).padStart(9, "0")}`);
    const text = words.join(" ");
    expect(text.length).toBeGreaterThan(2000);
    const tokens = searchTokens(text);
    // 15 words of 13 characters are 195 of them; a 16th would pass 200.
    expect(tokens).toEqual(words.slice(0, 15));
    expect(tokens.join("").length).toBeLessThanOrEqual(200);
  });
});
