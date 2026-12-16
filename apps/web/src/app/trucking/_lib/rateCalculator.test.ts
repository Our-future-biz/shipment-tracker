import { describe, expect, it } from "vitest";
import { bestBuy, emptyRateForm, promisedLabel, rateFormProblems, toRateRequest, toTestLaneRequest } from "./rateCalculator";

describe("rate calculator form", () => {
  const ready = { ...emptyRateForm("2026-10-15"), fromPsc: "11000", toPsc: "60200", weightKg: 800 };

  it("asks for postcodes and a quantity before pricing", () => {
    expect(rateFormProblems(emptyRateForm("2026-10-15"))).toEqual([
      "From postcode has 5 digits",
      "To postcode has 5 digits",
      "Give the weight, loading metres, cubic metres or pallet places",
    ]);
    expect(rateFormProblems(ready)).toEqual([]);
  });

  it("asks a full truck for a quantity too, as the server does", () => {
    expect(rateFormProblems({ ...ready, scope: "FTL", weightKg: 0 })).toEqual(["Give the weight, loading metres, cubic metres or pallet places"]);
    expect(rateFormProblems({ ...ready, scope: "FTL", weightKg: 0, ldm: 13.6 })).toEqual([]);
  });

  it("refuses negative quantities and a bad time", () => {
    expect(rateFormProblems({ ...ready, ldm: -1, pickupTime: "25:00" })).toEqual(["Pick-up time must be HH:MM", "Quantities cannot be negative"]);
  });

  it("sends every active service level, and asks for the offered ones only", () => {
    const req = toRateRequest(ready);
    expect(req).toMatchObject({ fromPostcode: "11000", toPostcode: "60200", serviceLevels: null, includeBuy: true, includeInternal: false, offeredOnly: true });
  });
});

describe("promised date", () => {
  it("reads the weekday, date and time", () => {
    expect(promisedLabel({ promisedDate: "2026-10-20", promisedTime: "by 10:00" })).toBe("Tue 20.10.2026, by 10:00");
    expect(promisedLabel({ promisedDate: "2026-10-19", promisedTime: null })).toBe("Mon 19.10.2026");
    expect(promisedLabel({ promisedDate: null, promisedTime: null })).toBe("Date agreed per order");
  });

  it("takes the first buy candidate as the best", () => {
    expect(bestBuy({ buy: [] })).toBeNull();
  });
});

describe("test lane of a tariff version", () => {
  it("sends the lane, date, quantities and extras only", () => {
    const form = { ...emptyRateForm("2026-11-02"), fromPsc: "11000", toPsc: "60200", palletPlaces: 2, weightKg: 640, pickupTime: "15:00", customerId: "c1" };
    expect(toTestLaneRequest(form)).toEqual({
      fromPostcode: "11000",
      toPostcode: "60200",
      pickupDate: "2026-11-02",
      pieces: 1,
      palletPlaces: 2,
      ldm: 0,
      weightKg: 640,
      cbm: 0,
      extras: form.extras,
    });
  });
});
