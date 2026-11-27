import { describe, expect, it } from "vitest";
import { switchEventText, switchMeaning } from "./switchText";

// The company switch's words (Owl Council 3, T6).
describe("the company switch in words", () => {
  it("says who sees Trucking, and from when", () => {
    expect(switchMeaning({ mode: "off", cutoverDay: "", open: false, pilot: [] })).toMatch(/^Trucking is off for this company: only superadmins/);
    expect(switchMeaning({ mode: "on", cutoverDay: "2027-01-11", open: false, pilot: [{ name: "Jana" }, { name: "Petr" }] })).toBe(
      "This company starts in Trucking on 11.01.2027: from then its pilot people (Jana, Petr) see it. Until then only superadmins do (to set up the hauliers, tariffs and service levels).",
    );
    expect(switchMeaning({ mode: "on", cutoverDay: "", open: true, pilot: [] })).toBe("This company works in Trucking: all its admins, managers and users see it.");
  });

  it("says each change of it", () => {
    expect(switchEventText({ mode: "on", cutoverDay: "2027-01-11", people: ["Jana"], note: "Pilot desk" })).toBe("On from 11.01.2027, for Jana — Pilot desk");
    expect(switchEventText({ mode: "off", cutoverDay: "", people: [], note: "" })).toBe("Off");
  });
});
