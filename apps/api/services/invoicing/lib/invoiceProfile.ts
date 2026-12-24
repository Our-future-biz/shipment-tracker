import { normaliseBankAccount } from "../../../lib/bankAccount";
import { COUNTRIES } from "../../../lib/geo/countries";
import type { BankAccount, InvoiceProfileChange } from "../schemas/invoiceProfile.schema";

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
  return /^[A-Z]{2}[0-9A-Z]{2,13}$/.test(dic) ? null : "DIČ must start with a 2-letter country code";
}

/** IBAN: country code, check digits, mod-97 check (ISO 13616). */
export function ibanError(iban: string): string | null {
  const s = iban.replace(/\s/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(s)) return "IBAN format is not valid";
  const rearranged = s.slice(4) + s.slice(0, 4);
  const numeric = rearranged.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let rest = 0;
  for (const ch of numeric) rest = (rest * 10 + Number(ch)) % 97;
  return rest === 1 ? null : "IBAN check digits do not match";
}

export function swiftError(swift: string): string | null {
  return /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(swift) ? null : "SWIFT/BIC must have 8 or 11 characters";
}

/** "prefix-number/bank" as the part of an IBAN after its check digits: bank, prefix, number. */
function domesticPart(account: string): string {
  const m = /^(?:(\d+)-)?(\d+)\/(\d{4})$/.exec(account)!;
  return `${m[3]}${(m[1] ?? "").padStart(6, "0")}${m[2]!.padStart(10, "0")}`;
}

// Czech and Slovak accounts are written alike (prefix-number/bank) and their IBANs hold the same digits.
const DOMESTIC = /^(CZ|SK)$/;

/**
 * What is wrong with the account number of a (normalised) bank account, or null. A Czech or Slovak one must be a
 * number a payment can be sent to, and the same account as the IBAN beside it: both are printed on the invoice, and
 * its QR payment goes to the IBAN. An account at a bank elsewhere (by its IBAN, else its SWIFT) is written the way
 * that country writes it, so it is not checked.
 */
export function accountNumberError(a: Pick<BankAccount, "accountNumber" | "iban" | "swift">): string | null {
  if (!a.accountNumber) return null;
  const MISMATCH = "the account number and the IBAN are of two different accounts";
  const account = normaliseBankAccount(a.accountNumber);
  const domestic = account?.includes("/") ? account : null;
  const iban = a.iban && !ibanError(a.iban) ? a.iban : "";
  const country = a.iban ? a.iban.slice(0, 2) : a.swift ? a.swift.slice(4, 6) : "CZ";
  if (!DOMESTIC.test(country)) return iban && domestic ? MISMATCH : null;
  if (!domestic) return account && account === iban ? null : "the account number is not valid; write it like 19-2000145399/0800";
  return iban && iban.slice(4) !== domesticPart(domestic) ? MISMATCH : null;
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
    bankAccounts: (input.bankAccounts ?? []).map((a) => ({
      currency: t(a.currency).toUpperCase(),
      bankName: t(a.bankName),
      accountNumber: t(a.accountNumber),
      iban: t(a.iban).replace(/\s/g, "").toUpperCase(),
      swift: t(a.swift).replace(/\s/g, "").toUpperCase(),
    })),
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

  const seen = new Set<string>();
  p.bankAccounts.forEach((a, i) => {
    const row = `Bank account ${i + 1}`;
    if (!/^[A-Z]{3}$/.test(a.currency)) errors.push(`${row}: currency must be a 3-letter code`);
    else if (seen.has(a.currency)) errors.push(`${row}: there is already an account for ${a.currency}`);
    seen.add(a.currency);
    if (!a.iban && !a.accountNumber) errors.push(`${row}: fill in the IBAN or the account number`);
    if (a.iban) {
      const e = ibanError(a.iban);
      if (e) errors.push(`${row}: ${e}`);
    }
    if (a.swift) {
      const e = swiftError(a.swift);
      if (e) errors.push(`${row}: ${e}`);
    }
    const account = accountNumberError(a);
    if (account) errors.push(`${row}: ${account}`);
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
 * The saved bank accounts money may not arrive on: saved before their numbers were checked. Shown in the settings and,
 * for the invoice's currency, before issuing.
 */
export function accountProblems(p: InvoiceProfileInput): { currency: string; problem: string }[] {
  return p.bankAccounts.flatMap((a) => {
    const problem = accountNumberError(a);
    return problem ? [{ currency: a.currency, problem }] : [];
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
