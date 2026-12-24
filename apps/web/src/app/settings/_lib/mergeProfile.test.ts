import { describe, expect, it } from "vitest";
import { mergeProfile, type ProfileValues } from "./mergeProfile";

const account = (iban: string) => ({ currency: "CZK", bankName: "", accountNumber: "", iban, swift: "" });
const base: ProfileValues = {
  companyName: "Us s.r.o.", street: "Dlouhá 1", city: "Praha", postalCode: "110 00", country: "CZ", ico: "", dic: "", vatPayer: true, registerEntry: "",
  email: "", phone: "", web: "", logoData: "", bankAccounts: [account("A")], defaultDueDays: 14, footerNote: "",
};

describe("mergeProfile", () => {
  it("takes over what they changed and I left alone, and keeps what I typed", () => {
    const r = mergeProfile(base, { ...base, city: "Brno" }, { ...base, bankAccounts: [account("B")] });
    expect(r.merged).toEqual({ ...base, city: "Brno", bankAccounts: [account("B")] });
    expect(r).toMatchObject({ taken: ["Bank accounts"], both: [] });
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
});
