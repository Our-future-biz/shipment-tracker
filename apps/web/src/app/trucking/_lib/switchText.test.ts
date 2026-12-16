import { describe, expect, it } from "vitest";
import { financeLine, financeOnPilot, switchEventText, switchMeaning, switchPeopleOptions } from "./switchText";

// The company switch's words (Owl Council 3, T6).
describe("the company switch in words", () => {
  it("says who sees Trucking, and from when", () => {
    expect(switchMeaning({ mode: "off", cutoverDay: "", open: false, pilot: [] })).toMatch(/^Trucking is off for this company: only superadmins/);
    expect(switchMeaning({ mode: "on", cutoverDay: "2027-01-11", open: false, pilot: [{ name: "Jana" }, { name: "Petr" }] })).toBe(
      "This company starts in Trucking on 11.01.2027: from then its pilot people (Jana, Petr) see it. Until then only superadmins do (to set up the hauliers, tariffs and service levels).",
    );
    expect(switchMeaning({ mode: "on", cutoverDay: "", open: true, pilot: [] })).toBe("This company works in Trucking: all its admins, managers and users see it.");
  });

  // Test Council X-Q2 (a): finance is named on the pilot list.
  it("says who does the finance work, and when nobody is named for it", () => {
    expect(financeLine({ mode: "off", finance: [] })).toBeNull();
    expect(financeLine({ mode: "on", finance: [{ name: "Iva" }, { name: "Ota" }] })).toBe("Finance: Iva, Ota.");
    expect(financeLine({ mode: "on", finance: [] })).toBe("Nobody is named for the finance work (entering haulier invoices, approving above 50,000 CZK, Mark paid and the Pohoda export).");
    // A finance person taken off the pilot list is no longer sent; with nobody named, everybody is a pilot person.
    expect(financeOnPilot(["a", "b"], ["a", "c"])).toEqual(["a"]);
    expect(financeOnPilot(["a", "b"], [])).toEqual(["a", "b"]);
    expect(switchEventText({ mode: "on", cutoverDay: "2027-01-11", people: ["Jana", "Iva"], finance: ["Iva"], note: "" })).toBe("On from 11.01.2027, for Jana, Iva; finance: Iva");
  });

  it("says each change of it", () => {
    expect(switchEventText({ mode: "on", cutoverDay: "2027-01-11", people: ["Jana"], note: "Pilot desk" })).toBe("On from 11.01.2027, for Jana — Pilot desk");
    expect(switchEventText({ mode: "off", cutoverDay: "", people: [], note: "" })).toBe("Off");
  });
});

describe("the people the switch card offers", () => {
  const onSwitch = [{ id: "U1", name: "Jana" }, { id: "u2", name: "Petr" }];

  it("names a person on the switch who can no longer work in Trucking, once the users are read", () => {
    const users = [
      { id: "u1", role: "manager", displayName: "Jana Nováková", email: "jana@x.cz" },
      { id: "u2", role: "warehouse", displayName: "Petr", email: "petr@x.cz" },
    ];
    expect(switchPeopleOptions(users, onSwitch, true)).toEqual([
      { value: "u1", label: "Jana Nováková (manager)" },
      { value: "u2", label: "Petr (no longer can work in Trucking)" },
    ]);
  });

  it("says nothing of anybody's role while the users are not read, or could not be", () => {
    expect(switchPeopleOptions([], onSwitch, false)).toEqual([
      { value: "u1", label: "Jana" },
      { value: "u2", label: "Petr" },
    ]);
  });
});
