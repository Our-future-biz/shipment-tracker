import { describe, expect, it } from "vitest";
import { openingHours, pickupAdvice } from "./pickupAdvice";

// Owl Council 2, S8: the text sent to the haulier with the pick-up PIN.

describe("the pick-up advice", () => {
  it("names the PIN, the reference, the hours and who is announced", () => {
    const text = pickupAdvice({
      pin: "481930",
      reference: " CZLCL00000299 ",
      hours: { opensAt: "07:00", closesAt: "15:30", workingDays: [1, 2, 3, 4, 5] },
      rows: [{ haulier: "ISHA Trans", licensePlate: "1AB 2345", driver: "" }, { haulier: "", licensePlate: "", driver: "" }],
    });
    expect(text.split("\n")).toEqual([
      "Pick-up advice",
      "Reference: CZLCL00000299",
      "Pick-up PIN: 481930",
      "The driver gives this PIN at the warehouse gate. Without it the cargo is not released; after three wrong tries the PIN is locked.",
      "Warehouse hours: Mon–Fri 07:00–15:30",
      "Warehouse address: (add the address)",
      "Announced: ISHA Trans, 1AB 2345",
      "The driver brings: this PIN, an ID, and the truck announced above (tell us before the truck comes if the truck or driver changes).",
    ]);
  });

  it("leaves out what it does not know", () => {
    const text = pickupAdvice({ pin: "000111", reference: "" });
    expect(text).not.toMatch(/Reference|Warehouse hours|Announced/);
    expect(text).toContain("Pick-up PIN: 000111");
  });

  it("writes the working days as runs", () => {
    expect(openingHours({ opensAt: "06:00", closesAt: "22:00", workingDays: [1, 2, 3, 5, 6] })).toBe("Mon–Wed, Fri–Sat 06:00–22:00");
    expect(openingHours({ opensAt: "06:00", closesAt: "22:00", workingDays: [] })).toBe("06:00–22:00");
    expect(openingHours(null)).toBe("");
  });
});
