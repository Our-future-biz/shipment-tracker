import { describe, expect, it } from "vitest";
import { changedBy, mergeProfile, profileChanged, type ProfileValues } from "./mergeProfile";

const account = (iban: string) => ({ currency: "CZK", bankName: "", accountNumber: "", iban, swift: "" });
const base: ProfileValues = {
  companyName: "Us s.r.o.", street: "Dlouhá 1", city: "Praha", postalCode: "110 00", country: "CZ", ico: "", dic: "", vatPayer: true, registerEntry: "",
  email: "", phone: "", web: "", logoData: "", bankAccounts: [account("A")], defaultDueDays: 14, footerNote: "",
};

describe("mergeProfile", () => {
  it("takes over what they changed and I left alone, and keeps what I typed", () => {
    const r = mergeProfile(base, { ...base, city: "Brno" }, { ...base, bankAccounts: [account("B")] });
    expect(r.merged).toEqual({ ...base, city: "Brno", bankAccounts: [account("B")] });
    expect(r).toMatchObject({ taken: ["Bank account CZK (changed)"], both: [] });
  });

  it("keeps mine and names the field when both changed it, unless to the same", () => {
    const r = mergeProfile(base, { ...base, city: "Brno", web: "a.cz" }, { ...base, city: "Ostrava", web: "a.cz" });
    expect(r.merged.city).toBe("Brno");
    expect(r).toMatchObject({ taken: [], both: ["City"] });
  });

  it("takes an empty field and a missing one for the same", () => {
    const mine = { ...base, footerNote: undefined as unknown as string };
    expect(mergeProfile(base, mine, { ...base, footerNote: "Thanks" }).merged.footerNote).toBe("Thanks");
  });

  it("takes a value typed with spaces for the one the server saved", () => {
    const mine = { ...base, city: "Brno ", bankAccounts: [account("cz65 0800")] };
    expect(mergeProfile(base, mine, { ...base, city: "Brno", bankAccounts: [account("CZ650800")] })).toMatchObject({ taken: [], both: [] });
  });
});

describe("mergeProfile, the bank accounts one by one", () => {
  const eur = { ...account("E"), currency: "EUR" };
  const usd = { ...account("U"), currency: "USD" };
  const of = (...bankAccounts: ProfileValues["bankAccounts"]) => ({ ...base, bankAccounts });

  it("takes their correction of one account beside the one added here", () => {
    const r = mergeProfile(base, of(account("A"), eur), of(account("B")));
    expect(r.merged.bankAccounts).toEqual([account("B"), eur]);
    expect(r).toMatchObject({ taken: ["Bank account CZK (changed)"], both: [] });
  });

  it("keeps the account they added, and drops the one they removed", () => {
    const r = mergeProfile(of(account("A"), usd), of(account("C"), usd), of(account("A"), eur));
    expect(r.merged.bankAccounts).toEqual([account("C"), eur]);
    expect(r).toMatchObject({ taken: ["Bank account USD (removed)", "Bank account EUR (added)"], both: [] });
  });

  it("names an account changed by both, with what is saved now", () => {
    const changed = mergeProfile(base, of(account("C")), of({ ...account("B"), bankName: "KB" }));
    expect(changed.merged.bankAccounts).toEqual([account("C")]);
    expect(changed.both).toEqual(["Bank account CZK (changed here; saved now: KB · B)"]);
    expect(mergeProfile(base, of(), of(account("B"))).both).toEqual(["Bank account CZK (removed here; saved now: B)"]);
    expect(mergeProfile(base, of(account("C")), of()).both).toEqual(["Bank account CZK (changed here; saved now: removed)"]);
    expect(mergeProfile(of(), of(account("C")), of(account("B"))).both).toEqual(["Bank account CZK (added here; saved now: B)"]);
  });
});

describe("mergeProfile, an account put under another currency here", () => {
  const X = "19-2000145399/0800";
  const no = (currency: string, accountNumber: string) => ({ currency, bankName: "", accountNumber, iban: "", swift: "" });
  const of = (...bankAccounts: ProfileValues["bankAccounts"]) => ({ ...base, bankAccounts });

  it("is named when it still has the number they changed or removed", () => {
    const changed = mergeProfile(of(no("CZK", X)), of(no("EUR", X)), of(no("CZK", "2000145399/0800")));
    expect(changed.merged.bankAccounts).toEqual([no("EUR", X)]);
    expect(changed.both).toEqual([
      "Bank account CZK (removed here; saved now: 2000145399/0800)",
      "Bank account EUR (still has the old number of CZK, which was changed to 2000145399/0800)",
    ]);
    expect(mergeProfile(of(no("CZK", X)), of(no("EUR", X)), of()).both).toEqual(["Bank account EUR (still has the old number of CZK, which was removed)"]);
    // Known by its IBAN here and by its number there.
    const byIban = { ...no("EUR", ""), iban: "CZ6508000000192000145399" };
    expect(mergeProfile(of(no("CZK", X)), of(byIban), of()).both).toHaveLength(1);
  });

  it("is named in the opposite order too: they moved the account, the number was changed or removed here", () => {
    const changed = mergeProfile(of(no("CZK", X)), of(no("CZK", "2000145399/0800")), of(no("EUR", X)));
    expect(changed.merged.bankAccounts).toEqual([no("CZK", "2000145399/0800"), no("EUR", X)]);
    expect(changed).toMatchObject({
      taken: ["Bank account EUR (added)"],
      both: ["Bank account CZK (changed here; saved now: removed)", "Bank account EUR (still has the old number of CZK, which was changed here to 2000145399/0800)"],
    });
    expect(mergeProfile(of(no("CZK", X)), of(), of(no("EUR", X))).both).toEqual(["Bank account EUR (still has the old number of CZK, which was removed here)"]);
  });

  it("is named when they put the same account under yet another one", () => {
    const r = mergeProfile(of(no("CZK", X)), of(no("EUR", X)), of(no("USD", X)));
    expect(r).toMatchObject({ taken: ["Bank account USD (added)"], both: ["Bank account EUR (the same account is saved for USD now)"] });
  });

  it("is not named when nobody touched that number, or one account serves two currencies", () => {
    expect(mergeProfile(of(no("CZK", X)), of(no("EUR", X)), { ...of(no("CZK", X)), city: "Brno" }).both).toEqual([]);
    const two = of(no("CZK", X), no("EUR", X));
    expect(mergeProfile(two, { ...two, city: "Brno" }, of(no("CZK", "2000145399/0800"), no("EUR", X))).both).toEqual([]);
  });

  it("gives an account without a currency a name", () => {
    expect(mergeProfile(of(), of(), of(no("", X))).taken).toEqual(["Bank account without a currency (added)"]);
  });
});

describe("profileChanged", () => {
  it("is no change once a value is back as it was, or only written with spaces", () => {
    expect(profileChanged(base, { ...base, city: " Praha " })).toBe(false);
    expect(profileChanged(base, { ...base, bankAccounts: [account("a ")] })).toBe(false);
    expect(profileChanged(base, { ...base, city: "Brno" })).toBe(true);
    expect(profileChanged(base, { ...base, logoData: "data:x" })).toBe(true);
    expect(profileChanged(base, { ...base, defaultDueDays: null as unknown as number })).toBe(true);
    expect(profileChanged(base, { ...base, bankAccounts: [] })).toBe(true);
  });
});

describe("changedBy", () => {
  const change = (day: number, by: string) => ({ at: `2026-12-0${day}T10:00:00.000Z`, by });
  const version = "2026-12-02T10:00:00.000Z";
  it("names who saved after the form was filled, and tells a save of one's own apart", () => {
    expect(changedBy([change(4, "me@x.cz"), change(3, "jana@x.cz"), change(1, "old@x.cz")], version, "me@x.cz")).toEqual({ you: false, names: "jana@x.cz" });
    expect(changedBy([change(4, "Me@x.cz"), change(1, "old@x.cz")], version, "me@x.cz")).toEqual({ you: true, names: "You" });
  });
  it("says someone else when the name is not known", () => {
    expect(changedBy([], version, "me@x.cz")).toEqual({ you: false, names: "Someone else" });
    expect(changedBy([change(4, "")], version, "")).toEqual({ you: false, names: "Someone else" });
    // Nobody of an older record.
    expect(changedBy([change(1, "old@x.cz")], version, "me@x.cz")).toEqual({ you: false, names: "Someone else" });
    expect(changedBy([change(1, "me@x.cz")], version, "me@x.cz")).toEqual({ you: false, names: "Someone else" });
  });
});
