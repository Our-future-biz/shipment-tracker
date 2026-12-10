import { COUNTRIES } from "@/lib/countries";

const COUNTRY_NAME = new Map(COUNTRIES.map((c) => [c.code, c.name]));

/** A country by its name, as the Addresses tab shows it; the code itself when the list has no name for it. */
export const countryName = (code: string) => COUNTRY_NAME.get(code) ?? code;

type AddressParts = { label?: string; street?: string; postalCode?: string; city?: string; country?: string };

/** An address in one line: label, street, postcode and city, the country by name. */
export const addressOneLine = (a: AddressParts) =>
  [a.label, a.street, [a.postalCode, a.city].filter(Boolean).join(" "), countryName(a.country ?? "")].filter(Boolean).join(", ");
