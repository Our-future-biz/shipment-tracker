// The Organization page's one search box, applied to each of its sections. Accents are ignored,
// the stroked letters' too (lib/fold), so "plzen" finds "Plzeň" and "lodz" "Łódź"; a row matches when it
// has every typed word, in any order, as in the app's main search.

import { foldIncludesWords } from "@/lib/fold";

export const matchesSearch = (search: string, ...values: (string | null | undefined)[]) =>
  foldIncludesWords(values.filter(Boolean).join(" "), search.trim());

// "Branches (4)", "Branches (1 of 4)" while a search hides some, and "Branches" while it is not known how many there are.
export const sectionTitle = (title: string, shown: number, total: number, known: boolean) =>
  known ? `${title} (${shown === total ? total : `${shown} of ${total}`})` : title;

export const emptyText = (search: string, nothingYet: string) => (search.trim() ? "No matches" : nothingYet);

// "Branch saved", and why it is not in the list when the search on the page hides it.
export const savedText = (what: string, search: string, ...values: (string | null | undefined)[]) =>
  matchesSearch(search, ...values) ? `${what} saved` : `${what} saved. It is not listed now: it does not match the search above.`;
