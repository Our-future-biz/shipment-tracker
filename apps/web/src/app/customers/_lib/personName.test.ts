import { describe, expect, it } from "vitest";
import { personName } from "./personName";

const users = [
  { id: "1", email: "jana.novak@firma.cz", displayName: "Jana Nováková" },
  { id: "2", email: "noname@firma.cz", displayName: " " },
];

describe("personName (CDB#18)", () => {
  it("shows a user stored by e-mail by their name, in any case", () => {
    expect(personName("Jana.Novak@firma.cz", users)).toBe("Jana Nováková");
  });

  it("keeps the e-mail for a user without a name, an unknown address, or while the users load", () => {
    expect(personName("noname@firma.cz", users)).toBe("noname@firma.cz");
    expect(personName("someone@else.cz", users)).toBe("someone@else.cz");
    expect(personName("jana.novak@firma.cz", [])).toBe("jana.novak@firma.cz");
  });

  it("is empty for nothing stored", () => {
    expect(personName("", users)).toBe("");
    expect(personName(null, users)).toBe("");
  });
});
