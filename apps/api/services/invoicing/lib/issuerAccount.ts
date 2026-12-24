import { normaliseBankAccount } from "../../../lib/bankAccount";
import { COUNTRIES } from "../../../lib/geo/countries";
import type { BankAccount } from "../schemas/invoiceProfile.schema";

// The company's own bank accounts, printed on its invoices: what makes one wrong or doubtful, how it is stored, and the
// IBAN a payment to it goes to. Pure functions; a check returns its message or null.

type AccountIds = Pick<BankAccount, "accountNumber" | "iban" | "swift">;

const plain = (s: string) => s.replace(/\s+/g, "").toUpperCase();

/** How many characters a country's IBAN has (ISO 13616 registry). */
const IBAN_LENGTHS: Record<string, number> = {
  AD: 24, AE: 23, AL: 28, AT: 20, AZ: 28, BA: 20, BE: 16, BG: 22, BH: 22, BI: 27, BR: 29, BY: 28, CH: 21, CR: 22, CY: 28, CZ: 24,
  DE: 22, DJ: 27, DK: 18, DO: 28, EE: 20, EG: 29, ES: 24, FI: 18, FK: 18, FO: 18, FR: 27, GB: 22, GE: 22, GI: 23, GL: 18, GR: 27,
  GT: 28, HN: 28, HR: 21, HU: 28, IE: 22, IL: 23, IQ: 23, IS: 26, IT: 27, JO: 30, KW: 30, KZ: 20, LB: 28, LC: 32, LI: 21, LT: 20,
  LU: 20, LV: 21, LY: 25, MC: 27, MD: 24, ME: 22, MK: 19, MN: 20, MR: 27, MT: 31, MU: 30, NI: 28, NL: 18, NO: 15, OM: 23, PK: 24,
  PL: 28, PS: 29, PT: 25, QA: 29, RO: 24, RS: 22, RU: 33, SA: 24, SC: 31, SD: 18, SE: 24, SI: 19, SK: 24, SM: 27, SO: 23, ST: 25,
  SV: 28, TL: 23, TN: 24, TR: 26, UA: 29, VA: 22, VG: 24, XK: 20, YE: 30,
};

// A country not in the registry above may join it: its IBAN's length is then not checked.
const COUNTRY_CODES = new Set([...COUNTRIES.map((c) => c.code), ...Object.keys(IBAN_LENGTHS)]);

/** ISO 13616: the text with its first four characters at the end and letters as numbers (A = 10), mod 97. */
function mod97(iban: string): number {
  const numeric = (iban.slice(4) + iban.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let rest = 0;
  for (const ch of numeric) rest = (rest * 10 + Number(ch)) % 97;
  return rest;
}

/** IBAN: a country that exists, its length there, the check digits, and in a Czech one a valid account number. */
export function ibanError(iban: string): string | null {
  const s = plain(iban);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(s)) return "IBAN format is not valid";
  const country = s.slice(0, 2);
  if (!COUNTRY_CODES.has(country)) return `IBAN starts with ${country}, which is not a country`;
  const length = IBAN_LENGTHS[country];
  if (length && s.length !== length) return `IBAN of ${country} has ${length} characters, this one has ${s.length}`;
  if (mod97(s) !== 1) return "IBAN check digits do not match";
  if (country === "CZ" && !normaliseBankAccount(s)) return "IBAN holds an account number that is not valid";
  return null;
}

export function swiftError(swift: string): string | null {
  if (!/^(.{8}|.{11})$/.test(swift)) return "SWIFT/BIC must have 8 or 11 characters";
  if (!/^[A-Z]{6}/.test(swift)) return "SWIFT/BIC must start with 6 letters (the bank and its country), like GIBACZPX";
  return /^[A-Z0-9]+$/.test(swift) ? null : "SWIFT/BIC holds only letters and digits";
}

// Czech and Slovak accounts are written alike (prefix-number/bank) and their IBANs hold the same digits.
const DOMESTIC = /^(CZ|SK)$/;
/** Written the Czech and Slovak way, valid or not. */
const DOMESTIC_FORM = /^(\d+-)?\d+\/\d{4}$/;

/**
 * Bank codes of Slovakia (NBS directory 227, November 2026, and a few closed banks), none of them in use in Czechia:
 * the two countries' account numbers can't be told apart otherwise.
 */
const SLOVAK_BANKS = new Set([
  "0200", "0720", "0900", "1100", "1111", "3000", "3100", "5200", "5600", "5900", "6500", "7300", "7500", "7930", "8020", "8050", "8100", "8120", "8130",
  "8160", "8170", "8180", "8191", "8320", "8330", "8360", "8370", "8400", "8420", "8430", "8450", "9950", "9952", "9955", "9956",
]);

/**
 * Bank codes of Czechia (CNB list 256, December 2026). A code on neither list (a new bank) is of the country its
 * SWIFT says; without one the IBAN has to be filled in.
 */
const CZECH_BANKS = new Set([
  "0100", "0300", "0600", "0710", "0800", "2010", "2060", "2070", "2100", "2200", "2220", "2250", "2600", "2700", "3030", "3060", "3500", "4300", "5500",
  "5800", "6000", "6200", "6210", "6300", "6363", "6600", "6700", "6800", "7101", "7910", "7950", "7960", "7970", "7990", "8030", "8040", "8060", "8090",
  "8150", "8198", "8220", "8250", "8255", "8265", "8500", "8610", "8620", "8660",
]);

/** The country of a SWIFT/BIC; "" when it is empty or not valid. */
const swiftCountry = (swift: string): string => (swift && !swiftError(swift) && COUNTRY_CODES.has(swift.slice(4, 6)) ? swift.slice(4, 6) : "");

/** The country of the account's bank: by the IBAN, else the SWIFT, else Czechia. A text that is neither tells nothing. */
function countryOf(a: AccountIds): string {
  const ofIban = /^[A-Z]{2}\d{2}/.test(a.iban) && COUNTRY_CODES.has(a.iban.slice(0, 2)) ? a.iban.slice(0, 2) : "";
  return ofIban || swiftCountry(a.swift) || "CZ";
}

/** "prefix-number/bank" (normalised) as the part of an IBAN after its check digits: bank, prefix, number. */
function domesticPart(account: string): string {
  const m = /^(?:(\d+)-)?(\d+)\/(\d{4})$/.exec(account)!;
  return `${m[3]}${(m[1] ?? "").padStart(6, "0")}${m[2]!.padStart(10, "0")}`;
}

/** The account number normalised, when it is a valid one written the Czech and Slovak way (or a Czech IBAN); else null. */
function domesticNumber(accountNumber: string): string | null {
  const account = normaliseBankAccount(accountNumber);
  return account?.includes("/") ? account : null;
}

const NUMBER_NOT_VALID = "the account number is not valid; write it like 19-2000145399/0800";

/**
 * What is wrong with the account number of a (normalised) bank account, or null. A Czech or Slovak one must be a
 * number a payment can be sent to, and the same account as the IBAN beside it: both are printed on the invoice, and
 * its QR payment goes to the IBAN. A number at a bank elsewhere is written the way that country writes it, so it is
 * checked only when it is written the Czech way.
 */
export function accountNumberError(a: AccountIds): string | null {
  if (!a.accountNumber) return null;
  const MISMATCH = "the account number and the IBAN are of two different accounts";
  const account = normaliseBankAccount(a.accountNumber);
  const domestic = domesticNumber(a.accountNumber);
  const iban = a.iban && !ibanError(a.iban) ? a.iban : "";
  if (DOMESTIC.test(countryOf(a))) {
    if (!domestic) return account && account === iban ? null : NUMBER_NOT_VALID;
    return iban && iban.slice(4) !== domesticPart(domestic) ? MISMATCH : null;
  }
  if (iban && account && account !== iban) return MISMATCH;
  return !domestic && DOMESTIC_FORM.test(plain(a.accountNumber)) ? NUMBER_NOT_VALID : null;
}

/** Everything a (normalised) bank account can't be saved with. */
export function accountErrors(a: AccountIds): string[] {
  if (!a.iban && !a.accountNumber) return ["fill in the IBAN or the account number"];
  return [a.iban && ibanError(a.iban), a.swift && swiftError(a.swift), accountNumberError(a)].filter((e): e is string => !!e);
}

// Territories whose banks have a SWIFT of their own but the IBAN of another country.
const IBAN_COUNTRY_OF: Record<string, string> = {
  AX: "FI", BL: "FR", GF: "FR", GP: "FR", MF: "FR", MQ: "FR", NC: "FR", PF: "FR", PM: "FR", RE: "FR", TF: "FR", WF: "FR", YT: "FR", GG: "GB", IM: "GB", JE: "GB",
};

/** What is worth a look on a bank account that can be saved: a warning, never a refusal. */
export function accountWarnings(a: AccountIds): string[] {
  const warnings: string[] = [];
  const bank = swiftCountry(a.swift);
  const country = a.iban.slice(0, 2);
  if (a.iban && bank && (IBAN_COUNTRY_OF[bank] ?? bank) !== country) warnings.push(`the IBAN is of ${country}, but the SWIFT/BIC of a bank in ${bank}`);
  if (!a.iban && domesticNumber(a.accountNumber) && !ibanFromNumber(a)) {
    warnings.push("the country of the account is not certain without its IBAN: fill in the IBAN, else invoices have no QR payment");
  } else if (!paymentIban({ ...a, currency: "", bankName: "" }) && (!bank || IBAN_LENGTHS[IBAN_COUNTRY_OF[bank] ?? bank])) {
    // A number at a bank abroad has no IBAN worked out. A bank in a country without IBANs (the US) has none to fill in.
    warnings.push("fill in the IBAN, else invoices have no QR payment");
  }
  return warnings;
}

/**
 * The account as it is stored: a Czech or Slovak number without padding zeros and spaces, and an IBAN written in the
 * number's field put where it belongs. Anything else stays as it was written.
 */
export function normaliseAccount(a: BankAccount): BankAccount {
  const base = { ...a, accountNumber: a.accountNumber.trim(), iban: plain(a.iban), swift: plain(a.swift) };
  const account = normaliseBankAccount(base.accountNumber);
  if (!account) return base;
  const typed = plain(base.accountNumber);
  const iban = base.iban || (typed.includes("/") ? "" : typed);
  if (account.includes("/")) return { ...base, accountNumber: account, iban };
  return { ...base, accountNumber: account === iban ? "" : base.accountNumber, iban };
}

/**
 * The IBAN of an account known by its number only, e.g. 19-2000145399/0800 -> CZ6508000000192000145399. "" when the
 * number is not valid, or it is not certain whether the bank is Czech or Slovak: a payment must not go to the
 * same number in the other country.
 */
export function ibanFromNumber(a: Pick<BankAccount, "accountNumber" | "swift">): string {
  const domestic = domesticNumber(a.accountNumber);
  if (!domestic) return "";
  const bban = domesticPart(domestic);
  const code = bban.slice(0, 4);
  const ofCode = CZECH_BANKS.has(code) ? "CZ" : SLOVAK_BANKS.has(code) ? "SK" : "";
  const ofSwift = swiftCountry(plain(a.swift));
  // A Slovak code alone is not enough: the number may as well be a Czech one with a typo in the code.
  const country = ofSwift || (ofCode === "CZ" ? "CZ" : "");
  if (!DOMESTIC.test(country) || (ofCode && ofCode !== country)) return "";
  return `${country}${String(98 - mod97(`${country}00${bban}`)).padStart(2, "0")}${bban}`;
}

/**
 * The IBAN an invoice's QR payment goes to: the account's own, else the one of its number. "" when the account can't be
 * right (stored before today's checks): a wrong IBAN, a wrong number, or the two of different accounts.
 */
export function paymentIban(account: BankAccount): string {
  const a = normaliseAccount(account);
  if ((a.iban && ibanError(a.iban)) || accountNumberError(a)) return "";
  return a.iban || ibanFromNumber(a);
}

/** Whether `account` (an IBAN or a number, as a bank statement names it) is one of the company's own. */
export function isOwnAccount(account: string, own: readonly Pick<BankAccount, "iban" | "accountNumber">[]): boolean {
  // A Czech or Slovak account by its bank and number, which its IBAN holds: so it is known by either.
  const key = (text: string) => {
    const domestic = domesticNumber(text);
    if (domestic) return domesticPart(domestic);
    const s = plain(text);
    return DOMESTIC.test(s.slice(0, 2)) && s.length === 24 ? s.slice(4) : s;
  };
  const wanted = key(account);
  return !!wanted && own.some((a) => key(a.iban) === wanted || key(a.accountNumber) === wanted);
}
