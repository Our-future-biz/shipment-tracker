import { describe, expect, it } from "vitest";
import { sameCompanyName } from "../companyName";

describe("sameCompanyName", () => {
  it("is one company whatever its legal form, accents and address, or when one name goes on where the other stops", () => {
    for (const [a, b] of [["Hračky Novák s.r.o.\nPraha", "HRACKY NOVAK"], ["Kovo spol. s r.o.", "Kovo s. r. o."], ["ACME", "ACME Praha a.s."]] as const) expect(sameCompanyName(a, b), a).toBe(true);
    for (const [a, b] of [["Kovo", "Kovosvit"], ["Ningbo Toys", "Ningbo Tools"], ["", ""], ["Kovo", " "]] as const) expect(sameCompanyName(a, b), a).toBe(false);
  });
});
