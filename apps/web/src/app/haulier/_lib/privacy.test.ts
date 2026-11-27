import { describe, expect, it } from "vitest";
import { CONTACTS_HIDDEN, privacySections } from "./privacy";

// The haulier's privacy notice (Owl Council 3, C9 · D29).
describe("the privacy notice", () => {
  it("names our company as the controller where the page knows it, and says the periods", () => {
    const named = privacySections("CTO Global Logistics s.r.o.");
    expect(named[0]!.text.en).toContain("CTO Global Logistics s.r.o.");
    expect(privacySections("")[0]!.text.en).toBe("The controller is the forwarder that gave you the transport.");
    const howLong = named.find((s) => s.heading.en === "How long")!.text;
    expect(howLong.en).toContain("12 months after delivery");
    expect(howLong.en).toContain("6 months");
    expect(howLong.en).toContain("10 years");
    expect(howLong.cs).toContain("12 měsíců");
    expect(named.map((s) => s.heading.en)).toEqual(["Who", "What", "Why", "Who sees it", "How long", "Your rights"]);
  });

  it("says why the stop contacts are gone, in both languages", () => {
    expect(CONTACTS_HIDDEN.en).toContain("14 days after delivery");
    expect(CONTACTS_HIDDEN.cs).toContain("14 dnů");
  });
});
