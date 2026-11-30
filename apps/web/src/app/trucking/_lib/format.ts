import { createElement } from "react";
import { businessDayOf, formatDate } from "@/lib/date";
import { EMPTY } from "@/styles/ui";
import { formatPsc } from "./hauliers";

// Small display helpers every Trucking list and card uses: sorting by text or number, a postcode
// with its city, and the grey dash of an empty cell. Tested in format.test.ts.

/** Sorts text the Czech way (Č after C, Ř after R). */
export const byText = (a: string, b: string) => a.localeCompare(b, "cs");

/** Sorts numbers; a missing one first. */
export const byNumber = (a: number | null, b: number | null) => (a ?? -Infinity) - (b ?? -Infinity);

/** "110 00 Praha": a five-digit postcode spaced, then the city; "" when neither is known. */
export const place = (psc: string, city: string) => [psc ? formatPsc(psc) : "", city].filter(Boolean).join(" ");

/**
 * A list's empty text while its rows are still being read: the grid's spinner alone sat over
 * "No trips yet" (user council x2), which read as an empty list.
 */
export const LOADING_TEXT = "Loading…";

/** The grey dash of an empty cell (EMPTY). */
export const dash = createElement("span", { className: EMPTY }, "—");

/** "16.10.2026": the day of a stored time on the company's calendar (Prague), whatever the viewer's clock; "" for none. */
export const pragueDate = (at: string | null | undefined) => formatDate(businessDayOf(at));

/**
 * A sentence ending in one full stop: the server's message often ends with its own, so
 * `${message}.` showed "..". Adds the stop only when the text does not end a sentence already.
 */
export const sentence = (text: string) => {
  const t = text.trimEnd();
  return /[.!?…]$/.test(t) ? t : `${t}.`;
};
