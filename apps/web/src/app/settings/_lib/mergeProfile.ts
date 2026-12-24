import type { InvoiceProfileInput } from "@/hooks/useInvoiceProfile";
import { samePayee, storedAccount } from "./bankAccountForm";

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
export const PROFILE_FIELDS = Object.keys(LABELS) as (keyof ProfileValues)[];

type Account = ProfileValues["bankAccounts"][number];

/** A value as the server saves it, so "Brno " is no other value than the saved one. */
const plain = (field: keyof ProfileValues, value: unknown): unknown => {
  if (typeof value !== "string") return value ?? "";
  if (field === "ico") return value.replace(/\s/g, "");
  if (field === "dic" || field === "country") return value.replace(/\s/g, "").toUpperCase();
  return value.trim();
};

const accountKey = (a: Account) => JSON.stringify(storedAccount(a));
const currencyOf = (a: Account) => storedAccount(a).currency;
const nameOf = (currency: string) => (currency ? `Bank account ${currency}` : "Bank account without a currency");
/** The accounts of one currency: one of them, as a rule (the server saves no more). */
const accountsIn = (p: ProfileValues, currency: string) => (p.bankAccounts ?? []).filter((a) => currencyOf(a) === currency);
const currenciesOf = (...lists: ProfileValues[]) => [...new Set(lists.flatMap((p) => (p.bankAccounts ?? []).map(currencyOf)))];
const sameAccounts = (a: Account[], b: Account[]) => a.length === b.length && a.every((x, i) => accountKey(x) === accountKey(b[i]!));

const same = (field: keyof ProfileValues, a: ProfileValues, b: ProfileValues): boolean =>
  field === "bankAccounts"
    ? currenciesOf(a, b).every((c) => sameAccounts(accountsIn(a, c), accountsIn(b, c)))
    : plain(field, a[field]) === plain(field, b[field]);

/** Whether the form holds anything else than what is saved. */
export const profileChanged = (saved: ProfileValues, mine: ProfileValues): boolean => PROFILE_FIELDS.some((field) => !same(field, saved, mine));

const accountText = (list: Account[]) => list.map((a) => [a.bankName, a.accountNumber, a.iban, a.swift].filter(Boolean).join(" · ")).join("; ");
const did = (before: Account[], after: Account[]) => (!before.length ? "added" : !after.length ? "removed" : "changed");

/**
 * What the form shows after a save was refused because the details were saved meanwhile. `base`: the details the form
 * was filled from; `mine`: what it holds now; `theirs`: what is saved now. A field left alone here takes their value
 * (`taken`), so the next save does not put the old one back; a field changed here stays as typed, and is named when
 * they changed it to something else (`both`). The bank accounts are compared one by one, by their currency, so an
 * account added here never brings back the old number of another one, nor removes one they added.
 */
export function mergeProfile(base: ProfileValues, mine: ProfileValues, theirs: ProfileValues): { merged: ProfileValues; taken: string[]; both: string[] } {
  const merged = { ...mine, bankAccounts: [...(mine.bankAccounts ?? [])] };
  const taken: string[] = [];
  const both: string[] = [];
  const take = <K extends keyof ProfileValues>(field: K) => {
    merged[field] = theirs[field];
  };
  for (const field of PROFILE_FIELDS) {
    if (field === "bankAccounts") {
      mergeAccounts();
      continue;
    }
    if (same(field, base, theirs) || same(field, mine, theirs)) continue;
    if (same(field, base, mine)) {
      take(field);
      taken.push(LABELS[field]);
    } else {
      both.push(LABELS[field]);
    }
  }
  return { merged, taken, both };

  function mergeAccounts() {
    for (const currency of currenciesOf(base, mine, theirs)) {
      const [was, here, there] = [base, mine, theirs].map((p) => accountsIn(p, currency)) as [Account[], Account[], Account[]];
      if (sameAccounts(was, there) || sameAccounts(here, there)) continue;
      if (sameAccounts(was, here)) {
        const at = merged.bankAccounts.findIndex((a) => currencyOf(a) === currency);
        const others = merged.bankAccounts.filter((a) => currencyOf(a) !== currency);
        // In the place it had; a new one goes last.
        const place = at < 0 ? others.length : at;
        merged.bankAccounts = [...others.slice(0, place), ...there, ...others.slice(place)];
        taken.push(`${nameOf(currency)} (${did(was, there)})`);
      } else {
        both.push(`${nameOf(currency)} (${did(was, here)} here; saved now: ${accountText(there) || "removed"})`);
      }
    }
    for (const account of merged.bankAccounts) nameMoved(account);
  }

  // An account put under another currency by one side keeps the number it had, while the other side changed, removed
  // or moved it.
  function nameMoved(account: Account) {
    const currency = currencyOf(account);
    const holds = (list: Account[]) => list.some((a) => samePayee(a, account));
    if (holds(accountsIn(base, currency))) return;
    const [byThem, byMe] = [theirs, mine].map((p) => holds(accountsIn(p, currency)));
    if (byThem && byMe) return;
    const other = byThem ? mine : theirs;
    const from = currenciesOf(base).find((c) => holds(accountsIn(base, c)) && !holds(accountsIn(other, c)));
    if (from === undefined) return;
    const moved = currenciesOf(other).find((c) => holds(accountsIn(other, c)));
    // Moved by both: said once, at the one put here.
    if (moved !== undefined && byThem) return;
    const now = accountText(accountsIn(other, from));
    const where = byThem ? " here" : "";
    both.push(
      moved !== undefined
        ? `${nameOf(currency)} (the same account is saved for ${moved || "no currency"} now)`
        : `${nameOf(currency)} (still has the old number of ${from || "the account without a currency"}, ${now ? `which was changed${where} to ${now}` : `which was removed${where}`})`,
    );
  }
}

/**
 * Who saved the details after `version`, the one the form was filled from: "you" when nobody else did (another window,
 * or a save whose answer was lost). With no record after it, who it was is not known. `changes`: the record of changes.
 */
export function changedBy(changes: { at: string; by: string }[], version: string, me: string): { you: boolean; names: string } {
  const people = [...new Set(changes.filter((c) => c.at > version).map((c) => c.by))];
  const others = people.filter((by) => !by || by.toLowerCase() !== me.toLowerCase());
  if (people.length && !others.length) return { you: true, names: "You" };
  return { you: false, names: others.filter(Boolean).join(", ") || "Someone else" };
}
