import { COUNTRIES } from "../../../lib/geo/countries";
import type { BankAccount, InvoiceProfileChange } from "../schemas/invoiceProfile.schema";
import { accountErrors, accountWarnings, normaliseAccount } from "./issuerAccount";

/**
 * Validation of the issuer details printed on invoices. Pure functions, so they are
 * unit-tested without a database. Each check returns an error message or null.
 */

export interface InvoiceProfileInput {
  companyName: string;
  street: string;
  city: string;
  postalCode: string;
  country: string;
  ico: string;
  dic: string;
  vatPayer: boolean;
  registerEntry: string;
  email: string;
  phone: string;
  web: string;
  logoData: string;
  bankAccounts: BankAccount[];
  defaultDueDays: number;
  footerNote: string;
}

/** Logo stored in the database as a data URL - keep it small. */
export const MAX_LOGO_CHARS = 400_000;

export const MAX_BANK_ACCOUNTS = 10;

/** Czech IČO: 8 digits, the last one is a mod-11 check digit. */
export function icoError(ico: string): string | null {
  if (!/^\d{8}$/.test(ico)) return "IČO must have 8 digits";
  const digits = ico.split("").map(Number);
  const sum = digits.slice(0, 7).reduce((s, d, i) => s + d * (8 - i), 0);
  const check = (11 - (sum % 11)) % 10;
  return check === digits[7] ? null : "IČO check digit does not match";
}

/** DIČ: country prefix + number, e.g. CZ12345678; Czech ones have 8-10 digits. */
export function dicError(dic: string): string | null {
  if (dic.startsWith("CZ")) return /^CZ\d{8,10}$/.test(dic) ? null : "Czech DIČ is CZ followed by 8-10 digits";
  if (!/^[A-Z]{2}/.test(dic)) return "DIČ must start with a 2-letter country code";
  return /^[A-Z]{2}[0-9A-Z]{2,13}$/.test(dic) ? null : `DIČ must have 2 to 13 letters or digits after ${dic.slice(0, 2)}, without dots or other signs`;
}

/** How the numbers after the prefix look in the EU countries' DIČ, and the same in words. */
const digits = (n: number): [RegExp, string] => [new RegExp(`^\\d{${n}}$`), `${n} digits`];
const FOREIGN_DIC: Record<string, [RegExp, string]> = {
  AT: [/^U\d{8}$/, "U and 8 digits"],
  BE: digits(10),
  BG: [/^\d{9,10}$/, "9 or 10 digits"],
  CY: [/^\d{8}[A-Z]$/, "8 digits and a letter"],
  DE: digits(9),
  DK: digits(8),
  EE: digits(9),
  EL: digits(9),
  ES: [/^[A-Z0-9]\d{7}[A-Z0-9]$/, "9 characters"],
  FI: digits(8),
  FR: [/^[A-Z0-9]{2}\d{9}$/, "11 characters"],
  HR: digits(11),
  HU: digits(8),
  IE: [/^[A-Z0-9]{8,9}$/, "8 or 9 characters"],
  IT: digits(11),
  LT: [/^(\d{9}|\d{12})$/, "9 or 12 digits"],
  LU: digits(8),
  LV: digits(11),
  MT: digits(8),
  NL: [/^\d{9}B\d{2}$/, "9 digits, B and 2 digits"],
  PL: digits(10),
  PT: digits(9),
  RO: [/^\d{2,10}$/, "2 to 10 digits"],
  SE: digits(12),
  SI: digits(8),
  SK: digits(10),
};

/** What is worth a look in a (normalised) profile that can be saved, apart from its bank accounts: never a refusal. */
export function profileWarnings(p: Pick<InvoiceProfileInput, "ico" | "dic">): string[] {
  if (!p.dic || dicError(p.dic)) return [];
  const [prefix, number] = [p.dic.slice(0, 2), p.dic.slice(2)];
  const form = FOREIGN_DIC[prefix];
  if (form && !form[0].test(number)) return [`DIČ ${p.dic} does not look complete: after ${prefix} it usually has ${form[1]}`];
  // A person's DIČ and that of a VAT group are longer and rightly differ from the IČO.
  if (prefix === "CZ" && number.length === 8 && p.ico && number !== p.ico) return [`DIČ ${p.dic} is of another company than IČO ${p.ico}: check both`];
  return [];
}

const COUNTRY_CODES = new Set(COUNTRIES.map((c) => c.code));

/** Trims every text field and normalises codes, so stored values are clean. */
export function normaliseProfile(input: InvoiceProfileInput): InvoiceProfileInput {
  const t = (v: string) => (v ?? "").trim();
  return {
    companyName: t(input.companyName),
    street: t(input.street),
    city: t(input.city),
    postalCode: t(input.postalCode),
    country: t(input.country).toUpperCase() || "CZ",
    ico: t(input.ico).replace(/\s/g, ""),
    dic: t(input.dic).replace(/\s/g, "").toUpperCase(),
    vatPayer: !!input.vatPayer,
    registerEntry: t(input.registerEntry),
    email: t(input.email),
    phone: t(input.phone),
    web: t(input.web),
    logoData: t(input.logoData),
    bankAccounts: (input.bankAccounts ?? []).map((a) =>
      normaliseAccount({ currency: t(a.currency).toUpperCase(), bankName: t(a.bankName), accountNumber: t(a.accountNumber), iban: t(a.iban), swift: t(a.swift) }),
    ),
    // Not cut to a whole number: 1.5 days is refused, never read as 1.
    defaultDueDays: Number(input.defaultDueDays),
    footerNote: t(input.footerNote),
  };
}

/** All problems with a (normalised) profile; an empty list means it can be saved. */
export function validateProfile(p: InvoiceProfileInput): string[] {
  const errors: string[] = [];
  if (p.ico) {
    const e = icoError(p.ico);
    if (e) errors.push(e);
  }
  if (p.dic) {
    const e = dicError(p.dic);
    if (e) errors.push(e);
  }
  if (p.vatPayer && p.companyName && !p.dic) errors.push("A VAT payer needs a DIČ");
  if (!COUNTRY_CODES.has(p.country)) errors.push(`"${p.country}" is not a country code (use e.g. CZ, SK, DE)`);
  if (p.email && !/^[^\s@,;]+@[^\s@,;.]+(\.[^\s@,;.]+)+$/.test(p.email)) errors.push(`"${p.email}" is not an e-mail address`);
  if (p.web && !/^(https?:\/\/)?[^\s/@.]+(\.[^\s/@.]+)+(\/\S*)?$/i.test(p.web)) errors.push(`"${p.web}" is not a web address`);
  if (!Number.isInteger(p.defaultDueDays) || p.defaultDueDays < 0 || p.defaultDueDays > 365) {
    errors.push("Default due days must be a whole number between 0 and 365");
  }
  if (p.logoData && !/^data:image\/(png|jpeg);base64,/.test(p.logoData)) errors.push("Logo must be a PNG or JPEG image");
  if (p.logoData.length > MAX_LOGO_CHARS) errors.push("Logo is too large (max. about 300 KB)");

  if (p.bankAccounts.length > MAX_BANK_ACCOUNTS) errors.push(`There can be at most ${MAX_BANK_ACCOUNTS} bank accounts, one per currency`);
  const seen = new Set<string>();
  p.bankAccounts.forEach((a, i) => {
    const row = `Bank account ${i + 1}`;
    if (!/^[A-Z]{3}$/.test(a.currency)) errors.push(`${row}: currency must be a 3-letter code`);
    else if (seen.has(a.currency)) errors.push(`${row}: there is already an account for ${a.currency}`);
    seen.add(a.currency);
    for (const e of accountErrors(a)) errors.push(`${row}: ${e}`);
  });
  return errors;
}

/**
 * What is still missing before an invoice can be issued. A profile can be saved half
 * filled in, but issuing needs these.
 */
export function missingForIssue(p: InvoiceProfileInput): string[] {
  const missing: string[] = [];
  if (!p.companyName) missing.push("company name");
  if (!p.street || !p.city || !p.postalCode) missing.push("address");
  if (!p.ico) missing.push("IČO");
  if (p.vatPayer && !p.dic) missing.push("DIČ");
  if (p.bankAccounts.length === 0) missing.push("bank account");
  return missing;
}

/**
 * The saved bank accounts money may not arrive on: saved before they were checked as now, or doubtful. One text per
 * account, shown in the settings and, for the invoice's currency, before issuing.
 */
export function accountProblems(p: InvoiceProfileInput): { currency: string; problem: string }[] {
  return p.bankAccounts.flatMap((a) => {
    const errors = accountErrors(a);
    const problems = errors.length ? errors : accountWarnings(a);
    return problems.length ? [{ currency: a.currency, problem: problems.join("; ") }] : [];
  });
}

const FIELD_LABELS: Record<Exclude<keyof InvoiceProfileInput, "bankAccounts" | "logoData">, string> = {
  companyName: "Company name",
  street: "Street",
  city: "City",
  postalCode: "Postal code",
  country: "Country",
  ico: "IČO",
  dic: "DIČ",
  vatPayer: "VAT payer",
  registerEntry: "Commercial register entry",
  email: "E-mail",
  phone: "Phone",
  web: "Web",
  defaultDueDays: "Default due days",
  footerNote: "Footer note",
};

const accountText = (a: BankAccount | undefined) =>
  a ? [a.bankName, a.accountNumber, a.iban, a.swift].filter(Boolean).join(" · ") : "";

/** What a save changed, field by field, for the record of changes; a logo only as set or not (never its picture). */
export function profileChanges(before: InvoiceProfileInput, after: InvoiceProfileInput): InvoiceProfileChange[] {
  const text = (v: string | number | boolean) => (typeof v === "boolean" ? (v ? "Yes" : "No") : String(v));
  const changes: InvoiceProfileChange[] = (Object.keys(FIELD_LABELS) as (keyof typeof FIELD_LABELS)[])
    .filter((f) => before[f] !== after[f])
    .map((f) => ({ field: FIELD_LABELS[f], from: text(before[f]), to: text(after[f]) }));
  const currencies = [...new Set([...before.bankAccounts, ...after.bankAccounts].map((a) => a.currency))];
  for (const c of currencies) {
    const [from, to] = [before, after].map((p) => accountText(p.bankAccounts.find((a) => a.currency === c)));
    if (from !== to) changes.push({ field: `Bank account ${c}`, from: from!, to: to! });
  }
  if (before.logoData !== after.logoData) {
    changes.push({ field: "Logo", from: before.logoData ? "A picture" : "", to: after.logoData ? (before.logoData ? "Another picture" : "A picture") : "" });
  }
  return changes;
}
