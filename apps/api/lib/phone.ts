import { APIError } from "encore.dev/api";

// A Czech phone number (+420 or 00420) has exactly 9 digits after the country code.
// Numbers without a country code or with another one are not checked here.
// The web forms apply the same rule (web/src/lib/phone.ts).

export const CZECH_PHONE_MESSAGE = "A Czech phone number (+420) must have exactly 9 digits";

const CZECH_PREFIX = /^(?:\+|00)420/;

/** The message when `value` is a +420 number without exactly 9 digits after the code; "" otherwise. */
export function czechPhoneProblem(value: string | null | undefined): string {
  const compact = (value ?? "").replace(/[\s\-./()]/g, "");
  if (!CZECH_PREFIX.test(compact)) return "";
  return /^\d{9}$/.test(compact.replace(CZECH_PREFIX, "")) ? "" : CZECH_PHONE_MESSAGE;
}

export const SLOVAK_PHONE_MESSAGE = "A Slovak phone number (+421) must have 9 digits, or 10 with the leading 0";
export const ZERO_PHONE_MESSAGE = "A phone number cannot be all zeros";

/**
 * The check of a customer's phone numbers (a contact's, a site's delivery notice): the Czech rule, 9 digits after +421
 * whether or not the leading 0 is typed too (an extension may follow), and never only zeros. "" when it is fine.
 */
export function contactPhoneProblem(value: string | null | undefined): string {
  const compact = (value ?? "").replace(/[\s\-./()]/g, "").replace(/^00/, "+");
  if (/^(?:\+42[01]|\+)?0+$/.test(compact)) return ZERO_PHONE_MESSAGE;
  if (compact.startsWith("+421")) {
    const national = compact.slice(4).replace(/(?:ext|x)\d+$/i, "").replace(/^0/, "");
    return /^[1-9]\d{8}$/.test(national) ? "" : SLOVAK_PHONE_MESSAGE;
  }
  return czechPhoneProblem(value);
}

/** Refuses a +420 number without exactly 9 digits; `label` names the field in the message. */
export function assertCzechPhone(value: string | null | undefined, label = "Phone"): void {
  const problem = czechPhoneProblem(value);
  if (problem) throw APIError.invalidArgument(`${label}: ${problem}`);
}

/** Refuses a customer's phone number contactPhoneProblem names; one still as it was `stored` stays, whatever it is. */
export function assertContactPhone(value: string | null | undefined, label = "Phone", stored?: string): void {
  const problem = value === stored ? "" : contactPhoneProblem(value);
  if (problem) throw APIError.invalidArgument(`${label}: ${problem}`);
}
