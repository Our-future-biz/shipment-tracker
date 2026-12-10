import { describe, expect, it } from "vitest";
import { addressOneLine, countryName } from "./addressLine";

describe("an address in one line", () => {
  it("names the country, as the Addresses tab does", () => {
    const line = addressOneLine({ label: "Účtárna", street: "Na Příkopě 1", postalCode: "110 00", city: "Praha", country: "CZ" });
    expect(line).toBe(`Účtárna, Na Příkopě 1, 110 00 Praha, ${countryName("CZ")}`);
    expect(countryName("CZ")).not.toBe("CZ");
  });

  it("keeps a code the list does not know, and leaves out empty parts", () => {
    expect(addressOneLine({ street: "Hauptstraße 5", city: "Wien", country: "XX" })).toBe("Hauptstraße 5, Wien, XX");
    expect(addressOneLine({ city: "Brno", country: "" })).toBe("Brno");
  });
});
