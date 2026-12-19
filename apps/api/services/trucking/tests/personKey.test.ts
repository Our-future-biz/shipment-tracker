import { describe, expect, it } from "vitest";
import { personKey, personOfKey } from "../lib/personKey";

const ids = new Map([["jana@firma.cz", "u-jana"]]);

describe("the person in the page address (Owl Council 4, K37)", () => {
  it("is never an e-mail, and is read back", () => {
    for (const email of ["jana@firma.cz", "old@firma.cz", ""]) {
      const key = personKey(email, ids);
      expect(key).not.toContain("@");
      expect(personOfKey(key, ids, ["jana@firma.cz", "old@firma.cz"])).toBe(email);
    }
    expect([personKey("jana@firma.cz", ids), personKey("", ids)]).toEqual(["u-jana", "nobody"]);
  });

  it("of nobody we know is nobody", () => {
    expect(personOfKey("u-other", ids, ["old@firma.cz"])).toBeNull();
    expect(personOfKey("jana@firma.cz", ids, ["jana@firma.cz"])).toBeNull();
  });

  it("given while the users could not be read still opens", () => {
    expect(personOfKey(personKey("jana@firma.cz", null), ids, ["jana@firma.cz"])).toBe("jana@firma.cz");
  });
});
