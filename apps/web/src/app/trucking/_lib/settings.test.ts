import { describe, expect, it } from "vitest";
import { EMPTY_HUB, HUB_STREET_MAX, MARGIN_FLOOR_HINT, hubIsSet, hubProblems, retentionRunText, settingsProblems, vehicleTypeProblems, waitingFreeOf, workingDaysText, type SettingsDraft } from "./settings";

const van = { code: "van", label: "Van", capacityLdm: 3, capacityKg: 1200, palletPlaces: 6, tailLift: false, active: true };
const draft: SettingsDraft = {
  serviceLevels: [{ code: "D1", label: "+1 day", workingDays: 1, cutoff: "12:00", active: true }],
  vehicleTypes: [van],
  factors: { kgPerLdm: 1750, kgPerCbm: 250, kgPerPalletPlace: 400 },
  marginFloor: { percent: 8, minAmountCzk: 300 },
  transportOrder: { emailSubject: "Transport order {orderRef}", emailBody: "Dear {haulier}" },
  hub: EMPTY_HUB,
  waitingFreeMinutes: { LTL: 30, FTL: 120 },
  adrSafetyAdviser: { name: "", phone: "", email: "" },
  carrierConditionsText: "",
};

describe("the ADR safety adviser (Owl Council 3, C3)", () => {
  it("may stay empty, but a name needs a phone or an e-mail", () => {
    expect(settingsProblems(draft)).toEqual([]);
    expect(settingsProblems({ ...draft, adrSafetyAdviser: { name: "Petr", phone: "", email: "" } })).toEqual([
      "ADR safety adviser: a name with a phone or an e-mail, or leave all three empty",
    ]);
    expect(settingsProblems({ ...draft, adrSafetyAdviser: { name: "Petr", phone: "+420 777", email: "" } })).toEqual([]);
  });
});

describe("vehicleTypeProblems", () => {
  it("passes a valid type", () => {
    expect(vehicleTypeProblems(van)).toEqual([]);
  });

  it("holds the contract's limits", () => {
    expect(vehicleTypeProblems({ ...van, code: "Mega 13.6" })).toContain("code uses a–z, 0–9 and _ only");
    expect(vehicleTypeProblems({ ...van, capacityLdm: 15.4 })).toEqual([]);
    expect(vehicleTypeProblems({ ...van, capacityLdm: 15.5 })).toContain("LDM must be above 0 and at most 15.4");
    expect(vehicleTypeProblems({ ...van, capacityKg: 0 })).toContain("kg must be above 0");
    expect(vehicleTypeProblems({ ...van, palletPlaces: 2.5 })).toContain("pallet places must be a whole number, 0 or more");
  });
});

describe("settingsProblems", () => {
  it("passes valid settings", () => {
    expect(settingsProblems(draft)).toEqual([]);
  });

  it("names each problem", () => {
    expect(
      settingsProblems({
        ...draft,
        serviceLevels: [{ ...draft.serviceLevels[0]!, cutoff: "25:00" }],
        vehicleTypes: [van, { ...van, label: "Van 2" }],
        marginFloor: { percent: 120, minAmountCzk: -1 },
        transportOrder: { emailSubject: " ", emailBody: "x" },
      }),
    ).toEqual([
      "+1 day: cut-off must be HH:MM",
      "Van 2: code van is used twice",
      "Margin floor % must be 0–100",
      "Minimum margin cannot be negative",
      "Transport-order e-mail subject is required",
    ]);
  });
});

describe("workingDaysText", () => {
  it("says when each level is due", () => {
    expect(workingDaysText("D1", 1)).toBe("1 working day");
    expect(workingDaysText("D3", 3)).toBe("3 working days");
    expect(workingDaysText("EXP_SAMEDAY", 0)).toBe("Same day");
    expect(workingDaysText("EXP_FIXED", 0)).toBe("Date agreed per order");
  });
});

describe("our warehouse (hub)", () => {
  const hub = { name: "CTO sklad", street: "Na Hůrce 1", postcode: "16100", city: "Praha", country: "CZ" as const };

  it("may stay empty, but not half-filled", () => {
    expect(hubProblems(EMPTY_HUB)).toEqual([]);
    expect(hubProblems(hub)).toEqual([]);
    expect(hubProblems({ ...EMPTY_HUB, city: "Praha" })).toEqual(["Our warehouse: name", "Our warehouse: postcode (PSČ) has 5 digits"]);
    // The street is optional, as on the server; it may be as long as the server saves (200).
    expect(hubProblems({ ...hub, street: "" })).toEqual([]);
    expect(hubProblems({ ...hub, street: "x".repeat(HUB_STREET_MAX) })).toEqual([]);
    expect(hubProblems({ ...hub, street: "x".repeat(HUB_STREET_MAX + 1) })).toEqual(["Our warehouse: street is at most 200 characters"]);
    expect(settingsProblems({ ...draft, hub: { ...hub, postcode: "161" } })).toEqual(["Our warehouse: postcode (PSČ) has 5 digits"]);
  });

  it("is set once name, PSČ and city are there, the street optional: the server's rule", () => {
    expect(hubIsSet(EMPTY_HUB)).toBe(false);
    expect(hubIsSet(null)).toBe(false);
    expect(hubIsSet(hub)).toBe(true);
    expect(hubIsSet({ ...hub, street: "" })).toBe(true);
    expect(hubIsSet({ ...hub, name: " " })).toBe(false);
    expect(hubIsSet({ ...hub, postcode: "" })).toBe(false);
    expect(hubIsSet({ ...hub, city: "" })).toBe(false);
  });
});

describe("the margin floor", () => {
  it("says a margin below either the percent or the amount is flagged, as the engine judges it", () => {
    expect(MARGIN_FLOOR_HINT).toBe("A margin below either is flagged before it goes to the customer.");
  });
});

describe("free waiting time", () => {
  it("defaults to LTL 30 and FTL 120 minutes for settings saved before it existed", () => {
    expect(waitingFreeOf(null)).toEqual({ LTL: 30, FTL: 120 });
    expect(waitingFreeOf({ waitingFreeTime: { ltlMinutes: 45, ftlMinutes: 90 } })).toEqual({ LTL: 45, FTL: 90 });
  });

  it("is whole minutes, 0 or more", () => {
    expect(settingsProblems({ ...draft, waitingFreeMinutes: { LTL: -5, FTL: 120 } })).toEqual(["Free waiting time LTL: whole minutes, 0 or more"]);
  });
});

describe("the retention job's last run in words (Owl Council 3, D29)", () => {
  const when = (iso: string) => iso.slice(0, 10);
  it("says what was removed, or that nothing was due", () => {
    expect(retentionRunText(null, when)).toBe("Not run yet.");
    expect(retentionRunText({ at: "2026-11-27T05:00:00Z", by: "the daily job", consignments: 0, trips: 0, events: 0, sessions: 0 }, when)).toBe(
      "Last run 2026-11-27 by the daily job: nothing was due.",
    );
    expect(retentionRunText({ at: "2026-11-27T05:00:00Z", by: "Lukáš", consignments: 2, trips: 1, events: 5, sessions: 0 }, when)).toBe(
      "Last run 2026-11-27 by Lukáš: personal data removed from 2 bookings, 1 trip, 5 history entries.",
    );
  });
});
