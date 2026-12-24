import type { Location } from "@/hooks/useOrgUnits";
import { fold } from "@/lib/fold";

/** A city in the branch dialog's list, with its texts as the search compares them. */
export interface CityOption {
  value: number;
  label: string;
  code: string;
  /** Its names: the list's own, and the English ones. */
  names: string[];
  /** Everything it is found by, in words. */
  text: string;
}

// "Praha (CZPRG)" and "Springfield, Illinois" are searched by their words.
const words = (text: string) => fold(text).replace(/[(),]/g, " ").replace(/\s+/g, " ").trim();

// A country has up to tens of thousands of places, all compared with the same typed text: it is folded once.
let typed = { query: "", words: "" };
function queryWords(query: string): string {
  if (typed.query !== query) typed = { query, words: words(query) };
  return typed.words;
}

export function cityOption(l: Location): CityOption {
  // "Springfield, Illinois (USSPI)": the region and the code tell apart places of the same name.
  const label = `${l.name}${l.subdivisionName ? `, ${l.subdivisionName}` : ""} (${l.code})`;
  const names = [l.name, l.nameAscii, ...(l.englishNames ?? [])].map(words);
  return { value: l.id, label, code: words(l.code), names, text: ` ${[words(label), ...names].join(" ")}` };
}

/** The city a branch already has, by its saved name, until the list of cities is read. */
export const savedCityOption = (id: number, city: string): CityOption => ({ value: id, label: city, code: "", names: [words(city)], text: ` ${words(city)}` });

/** Whether the city has every typed word in its name (with or without accents, or in English), its region or its code. */
export const cityMatches = (city: CityOption, query: string): boolean => queryWords(query).split(" ").every((word) => city.text.includes(word));

/** How near a found city is to the text, nearest first: the very code or name, a name that starts with it, a word that does, any other. */
export function cityRank(city: CityOption, query: string): number {
  const q = queryWords(query);
  if (!q || city.code === q || city.names.includes(q)) return 0;
  if (city.names.some((name) => name.startsWith(q))) return 1;
  return city.text.includes(` ${q}`) ? 2 : 3;
}
