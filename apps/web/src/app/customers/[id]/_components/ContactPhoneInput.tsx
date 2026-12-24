"use client";

import { useState } from "react";
import { Input, Space } from "antd";
import { getCountries, getCountryCallingCode, parsePhoneNumberFromString } from "libphonenumber-js";
import type { CountryCode } from "libphonenumber-js";
import { COUNTRIES, flagOf } from "@/lib/countries";
import { SearchSelect } from "@/components/SearchSelect";
import { foldIncludes } from "@/lib/fold";
import { countryMatches, countryRank } from "@/lib/places";
import { contactPhoneProblem } from "@/lib/phone";

// Numbers saved without a country code are Czech; a new number starts there too.
export const DEFAULT_PHONE_COUNTRY: CountryCode = "CZ";

// Country names as everywhere else in the app (lib/countries); a calling-code region it lacks keeps its code.
const COUNTRY_NAMES = new Map(COUNTRIES.map((c) => [c.code, c.name]));

interface CountryOption {
  value: CountryCode;
  dialCode: string;
  name: string;
}

const COUNTRY_OPTIONS: CountryOption[] = getCountries()
  .map((country) => ({ value: country, dialCode: getCountryCallingCode(country), name: COUNTRY_NAMES.get(country) ?? country }))
  .sort((a, b) => a.name.localeCompare(b.name));

// The digits of a dialling code typed as "+49", "0049" or "49"; null for any other text.
const typedDialCode = (query: string) => /^(?:\+|00)?\s*(\d+)$/.exec(query.trim())?.[1] ?? null;

/** Whether typed text finds a country of the dialling-code list: as every country picker does, or by the code. */
export function phoneCountryMatches({ value, dialCode, name }: CountryOption, query: string): boolean {
  const digits = typedDialCode(query);
  return digits ? dialCode.includes(digits) : countryMatches(value, query) || foldIncludes(`${name} +${dialCode} ${value}`, query);
}

// Of the countries that share a dialling code, the one it is known for: "+1" lists the United States first, not American Samoa.
const MAIN_COUNTRY: Record<string, CountryCode> = {
  "1": "US", "7": "RU", "39": "IT", "44": "GB", "47": "NO", "61": "AU", "212": "MA", "262": "RE", "290": "SH", "358": "FI", "590": "GP", "599": "CW",
};

/** How near a found country is to the text, nearest first. */
export function phoneCountryRank({ value, dialCode }: CountryOption, query: string): number {
  const digits = typedDialCode(query);
  if (!digits) return countryRank(value, query);
  if (dialCode === digits) return (MAIN_COUNTRY[dialCode] ?? value) === value ? 0 : 1;
  return dialCode.startsWith(digits) ? 2 : 3;
}

const CALLING_COUNTRIES = new Set<string>(getCountries());

// The country a new number starts in: the customer's own (Tokyo, JP → +81), else Czech.
export function phoneCountry(country?: string | null): CountryCode {
  const code = (country ?? "").trim().toUpperCase();
  return CALLING_COUNTRIES.has(code) ? (code as CountryCode) : DEFAULT_PHONE_COUNTRY;
}

interface PhoneParts {
  country: CountryCode;
  national: string;
}

// A stored number split into the country and the rest. One that cannot be read stays whole in the number field.
export function splitPhone(value: string): PhoneParts {
  const parsed = value.trim() ? parsePhoneNumberFromString(value, DEFAULT_PHONE_COUNTRY) : undefined;
  if (!parsed) return { country: DEFAULT_PHONE_COUNTRY, national: value.trim() };
  return { country: parsed.country ?? DEFAULT_PHONE_COUNTRY, national: parsed.formatNational() };
}

// The number as it is stored: in international format ("+420 774 237 000") when it can be read, otherwise the
// country code and the digits as typed. No digits give "".
// A number typed with its own code ("+44 20 …", "0044 20 …") is taken as typed, whatever country is
// picked, so it never becomes "+420 +44 …".
export function joinPhone({ country, national }: PhoneParts): string {
  const digits = national.trim().replace(/^00\s*(?=[1-9])/, "+");
  if (!digits) return "";
  if (digits.startsWith("+")) {
    const own = parsePhoneNumberFromString(digits);
    return own?.isPossible() ? own.formatInternational() : digits;
  }
  const parsed = parsePhoneNumberFromString(digits, country);
  return parsed?.isPossible() ? parsed.formatInternational() : `+${getCountryCallingCode(country)} ${digits}`;
}

// Why a number cannot be saved ("" when it can): the rules shared with the API, then a plausible length for its
// country. Nothing typed is cut to fit - a digit too many or an extension is for the user to correct.
export function phoneProblem(value: string): string {
  if (!value) return "";
  const problem = contactPhoneProblem(value);
  if (problem) return problem;
  const parsed = parsePhoneNumberFromString(value, DEFAULT_PHONE_COUNTRY);
  return parsed?.isPossible() && /[1-9]/.test(parsed.nationalNumber) ? "" : "Enter a valid phone number";
}

// The form's rule. A number still as it was stored passes, so a contact with an old one can be saved.
export const phoneRules = (stored = "") => [
  {
    validator: (_: unknown, value?: string) => {
      const problem = value === stored ? "" : phoneProblem(value ?? "");
      return problem ? Promise.reject(new Error(problem)) : Promise.resolve();
    },
  },
];

interface ContactPhoneInputProps {
  // Set by Form.Item: the number as stored.
  value?: string;
  onChange?: (value: string) => void;
  onPressEnter?: () => void;
  id?: string;
  // The customer's country: the code an empty number starts with, followed until a number is typed.
  defaultCountry?: string | null;
}

// Country (flag and dialling code) and the number. The parts are kept here as typed: read back from the joined
// value, a code shared by several countries (+1) would jump to another one.
// A value set from outside (the form reset or filled) is split again; the echo of this field's own
// change is not, so the country picked stays. With no number yet, the code follows `defaultCountry`.
export function ContactPhoneInput({ value = "", onChange, onPressEnter, id, defaultCountry }: ContactPhoneInputProps) {
  const startCountry = phoneCountry(defaultCountry);
  const [parts, setParts] = useState<PhoneParts>(() => (value.trim() ? splitPhone(value) : { country: startCountry, national: "" }));
  const [known, setKnown] = useState(value);
  const [knownStart, setKnownStart] = useState(startCountry);
  if (value !== known) {
    setKnown(value);
    if (value !== joinPhone(parts)) setParts(value.trim() ? splitPhone(value) : { country: startCountry, national: "" });
  }
  if (startCountry !== knownStart) {
    setKnownStart(startCountry);
    if (!parts.national.trim()) setParts({ ...parts, country: startCountry });
  }

  const update = (next: PhoneParts) => {
    const joined = joinPhone(next);
    setParts(next);
    setKnown(joined);
    onChange?.(joined);
  };

  return (
    <Space.Compact block>
      <SearchSelect<CountryCode, CountryOption & { label: React.ReactNode }>
        aria-label="Country code"
        value={parts.country}
        onChange={(country) => update({ ...parts, country })}
        filterOption={(input, option) => !!option && phoneCountryMatches(option as CountryOption, input)}
        filterSort={(a, b, { searchValue }) => phoneCountryRank(a, searchValue) - phoneCountryRank(b, searchValue)}
        popupMatchSelectWidth={300}
        className="!w-[130px] shrink-0"
        options={COUNTRY_OPTIONS.map((option) => ({
          ...option,
          label: (
            <span className="flex items-center gap-2">
              <span aria-hidden>{flagOf(option.value)}</span>
              <span>+{option.dialCode}</span>
            </span>
          ),
        }))}
        optionRender={(option) => {
          const country = COUNTRY_OPTIONS.find((c) => c.value === option.value);
          return (
            <span className="flex items-center gap-2">
              <span aria-hidden>{flagOf(String(option.value))}</span>
              <span className="flex-1 truncate">{country?.name}</span>
              <span className="text-slate-400 tabular-nums">+{country?.dialCode}</span>
            </span>
          );
        }}
      />
      <Input
        id={id}
        aria-label="Phone number"
        inputMode="tel"
        placeholder="123 456 789"
        value={parts.national}
        onChange={(e) => update({ ...parts, national: e.target.value })}
        onPressEnter={onPressEnter}
      />
    </Space.Compact>
  );
}
