import { z } from "zod";
import { APIError } from "encore.dev/api";
import { isRealYmd } from "../../../lib/businessDate";
import { isTariffCurrency } from "./cellCurrency";
import { readCountry } from "./countryNames";

// The pieces every kind of tariff layout is checked with, whether the AI proposed it or a user
// corrected it - column letters, rows, sheets, dates, codes, links and terms - and how the AI's
// answer is tidied where it only falls short in small things. Pure.

export const letter = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{1,3}$/, "must be a column letter, e.g. C");

/** A 1-based sheet row; Excel has at most 1,048,576. */
export const rowNumber = z.number().int().min(1).max(1_048_576);

/** A sheet's name as the file has it (Excel allows 31 characters; a CSV file's sheet is named after the file). */
export const sheetName = z.string().min(1).max(200);

export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "must be a date YYYY-MM-DD")
  .refine(isRealYmd, "is not a real date");

export const countryCode = (example: string) =>
  z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/, `must be a country code, e.g. ${example}`)
    .refine((c) => readCountry(c) !== null, `must be a country code, e.g. ${example}`)
    // UK and EL are in use for GB and GR, which the addresses have.
    .transform((c) => readCountry(c) ?? c);

export const currencyCode = (example: string) =>
  z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, `must be a currency code, e.g. ${example}`)
    .refine(isTariffCurrency, `is not a currency the app can convert, e.g. ${example}`);

/**
 * A currency as the file has it, for a part of a tariff in one of its own (a surcharge, a table): one the
 * app can't convert is a finding there, and no reason to refuse all the other prices.
 */
export const writtenCurrencyCode = (example: string) =>
  z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, `must be a currency code, e.g. ${example}`)
    // The yuan goes by these names too.
    .transform((c) => (c === "RMB" || c === "CNH" ? "CNY" : c));

/** The web links of a tariff, with a label each. */
export const linkList = z
  .array(
    z.object({
      label: z.string().trim().min(1).max(200),
      url: z
        .string()
        .trim()
        .max(2000)
        .url()
        .refine((u) => /^https?:\/\//i.test(u), "must be a web link"),
    }),
  )
  .max(10);

/** What the prices include and the tariff's terms, one line each. */
export const conditionList = (max: number) => z.array(z.string().trim().min(1).max(500)).max(max);

export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** An AI's links made fit for checking: mail links dropped, "www." ones given https://, at most 10. */
export function tidyLinks(input: unknown): { label: string; url: string }[] {
  return asArray(input)
    .filter(isRecord)
    .map((l) => ({ label: String(l.label ?? "").trim().slice(0, 200) || "Link", url: String(l.url ?? "").trim() }))
    .map((l) => (/^www\./i.test(l.url) ? { ...l, url: `https://${l.url}` } : l))
    .filter((l) => /^https?:\/\/[^\s]+$/i.test(l.url) && l.url.length <= 2000)
    .slice(0, 10);
}

/**
 * An AI's terms made fit for checking: empty lines dropped, at most `max` of at most 500 characters.
 * What is cut is said where the terms are read: a long one ends with "…", and the last line counts
 * those left out.
 */
export function tidyConditions(input: unknown, max = 30): string[] {
  const terms = asArray(input)
    .map((c) => String(c ?? "").trim())
    .filter(Boolean)
    .map((c) => (c.length > 500 ? `${c.slice(0, 499)}…` : c));
  if (terms.length <= max) return terms;
  return [...terms.slice(0, max - 1), `${terms.length - max + 1} more conditions are not listed here: see the tariff file`];
}

// What is wrong with a value, in words that follow its field's name ("First price row must be at
// most 1,048,576"); a message a schema gives itself comes first.
const inWords: z.ZodErrorMap = (issue, ctx) => {
  const number = (n: number | bigint) => n.toLocaleString("en-US");
  switch (issue.code) {
    case "invalid_type":
      if (issue.received === "null" || issue.received === "undefined") return { message: "is missing" };
      return { message: issue.expected === "integer" ? "must be a whole number" : `must be a ${issue.expected === "string" ? "text" : issue.expected}` };
    case "too_small":
      if (issue.type === "array" || issue.type === "string") return { message: issue.minimum === 1 ? "is empty" : `needs at least ${number(issue.minimum)}` };
      return { message: `must be ${issue.inclusive ? "at least" : "more than"} ${number(issue.minimum)}` };
    case "too_big":
      if (issue.type === "array") return { message: `can be at most ${number(issue.maximum)}` };
      if (issue.type === "string") return { message: `is longer than ${number(issue.maximum)} characters` };
      return { message: `must be ${issue.inclusive ? "at most" : "less than"} ${number(issue.maximum)}` };
    case "invalid_string":
      return { message: issue.validation === "url" ? "must be a web link, e.g. https://example.com" : "is not written as it should be" };
    case "invalid_enum_value":
      return { message: `must be one of ${issue.options.join(", ")}` };
    default:
      return { message: ctx.defaultError };
  }
};

/**
 * A layout as checked and tidied by its schema; one that does not hold is refused with the first
 * problem found, its field named as the user sees it where `fieldName` knows it, else by its key path.
 */
export function parseLayout<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, input: unknown, fieldName?: (path: (string | number)[]) => string | null): T {
  const parsed = schema.safeParse(input, { errorMap: inWords });
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0]!;
  const where = fieldName?.(issue.path) ?? issue.path.join(".");
  throw APIError.invalidArgument(`The tariff layout is not usable: ${where ? `${where} ` : ""}${issue.message}`);
}
