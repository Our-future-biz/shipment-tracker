import type { InvoiceProfileInput } from "@/hooks/useInvoiceProfile";

export type ProfileValues = Omit<InvoiceProfileInput, "version">;

const LABELS: Record<keyof ProfileValues, string> = {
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
  logoData: "Logo",
  bankAccounts: "Bank accounts",
  defaultDueDays: "Default due days",
  footerNote: "Footer note",
};
const FIELDS = Object.keys(LABELS) as (keyof ProfileValues)[];

const accounts = (list: ProfileValues["bankAccounts"]) => (list ?? []).map((a) => [a.currency, a.bankName, a.accountNumber, a.iban, a.swift].map((v) => v ?? ""));
const same = (field: keyof ProfileValues, a: ProfileValues, b: ProfileValues): boolean =>
  field === "bankAccounts" ? JSON.stringify(accounts(a.bankAccounts)) === JSON.stringify(accounts(b.bankAccounts)) : (a[field] ?? "") === (b[field] ?? "");

/**
 * What the form shows after a save was refused because someone else saved meanwhile. `base`: the details the form was
 * filled from; `mine`: what it holds now; `theirs`: what is saved now. A field left alone here takes their value
 * (`taken`), so the next save does not put the old one back; a field changed here stays as typed, and is named when
 * they changed it to something else (`both`).
 */
export function mergeProfile(base: ProfileValues, mine: ProfileValues, theirs: ProfileValues): { merged: ProfileValues; taken: string[]; both: string[] } {
  const merged = { ...mine };
  const taken: string[] = [];
  const both: string[] = [];
  const take = <K extends keyof ProfileValues>(field: K) => {
    merged[field] = theirs[field];
  };
  for (const field of FIELDS) {
    if (same(field, base, theirs) || same(field, mine, theirs)) continue;
    if (same(field, base, mine)) {
      take(field);
      taken.push(LABELS[field]);
    } else {
      both.push(LABELS[field]);
    }
  }
  return { merged, taken, both };
}
