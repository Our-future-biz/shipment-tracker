import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~encore/clients", () => ({ holidays: { _internalHolidaysNational: vi.fn() } }));

import { holidays } from "~encore/clients";
import { closedStopTexts, countriesAhead } from "../lib/stopDays";
import { stopDaysOff } from "../lib/stopHolidays";

const TODAY = "2027-01-04";
const booking = (over: object = {}) => ({
  pickupDate: "2027-01-05", promisedDate: "2027-01-06", pickedUpAt: null, gateInAt: null, deliveredAt: null, cancelledAt: null, selfDelivered: false,
  pickup: { country: "CZ" }, delivery: { country: "SK" }, ...over,
});
const OFF = new Map([["SK", ["2027-01-06"]], ["DE", ["2027-01-05"]]]);

beforeEach(() => void vi.mocked(holidays._internalHolidaysNational).mockReset().mockResolvedValue({ dates: ["2027-01-15", "2027-01-06"] }));

describe("a stop abroad on a day off there", () => {
  it("is named with its day and country", () => {
    expect(closedStopTexts(booking(), TODAY, OFF)).toEqual(["Delivery on Wed 6.1. is a public holiday in Slovakia: check that somebody is there"]);
    expect(closedStopTexts(booking({ pickup: { country: "DE" }, delivery: { country: "CZ" } }), TODAY, OFF)).toEqual(["Pick-up on Tue 5.1. is a public holiday in Germany: check that somebody is there"]);
  });
  it("is no news once the stop is done, its day has passed, the customer brings the goods or the booking is cancelled", () => {
    expect(closedStopTexts(booking({ deliveredAt: new Date() }), TODAY, OFF)).toEqual([]);
    expect(closedStopTexts(booking({ cancelledAt: new Date() }), TODAY, OFF)).toEqual([]);
    expect(closedStopTexts(booking(), "2027-01-07", OFF)).toEqual([]);
    for (const done of [{ pickedUpAt: new Date() }, { gateInAt: new Date() }, { selfDelivered: true }]) expect(closedStopTexts(booking({ pickup: { country: "DE" }, delivery: { country: "CZ" }, ...done }), TODAY, OFF)).toEqual([]);
  });
  it("asks only for the countries still ahead, never for ours", () => {
    expect(countriesAhead([booking(), booking({ pickup: { country: "DE" } }), booking({ delivery: { country: "CZ" } })], TODAY)).toEqual(["SK", "DE"]);
  });
});

describe("the days off at the stops", () => {
  it("are those by law and those uploaded, read once per country and not at all for Czechia", async () => {
    expect(await stopDaysOff("c1", { pickup: { country: "CZ" }, delivery: { country: "SK" } }, "2027-01-02", "2027-01-20")).toEqual({ pickup: [], delivery: ["2027-01-06", "2027-01-15"] });
    expect(holidays._internalHolidaysNational).toHaveBeenCalledWith({ country: "SK", from: "2027-01-02", to: "2027-01-20" }, { authData: expect.objectContaining({ companyID: "c1" }) });
    await stopDaysOff("c1", { pickup: { country: "SK" }, delivery: { country: "SK" } }, "2027-01-02", "2027-01-20");
    expect(holidays._internalHolidaysNational).toHaveBeenCalledTimes(2);
  });
});
