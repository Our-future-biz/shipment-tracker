import { describe, expect, it } from "vitest";
import { bookingExtras, carriedApproval, quoteBookingRefusal, type QuoteBooking } from "../lib/quoteRules";

// A booking priced from a quote matches the quote (Owl Council 3, S1 · S10, D21).

const quote = (road: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({
  quoteNumber: "Q1",
  data: {
    roadPricing: { serviceLevel: "D1", serviceLabel: "+1 working day" },
    road: { palletPlaces: 4, ldm: 2, weightKg: 1500, cbm: 6, extras: { adr: false, tailLift: false, avizace: true, timeWindow: false, b2c: false, nonStackable: false }, ...road },
    ...extra,
  },
});
const booking = (over: Partial<QuoteBooking["load"]> = {}, stops: Partial<QuoteBooking["delivery"]> = {}): QuoteBooking => ({
  serviceLevel: null,
  load: { palletPlaces: 4, ldm: 2, weightKg: 1500, cbm: 6, adr: false, tailLift: false, b2c: false, nonStackable: false, ...over },
  pickup: { avizaceRequired: false, windowFrom: null, windowTo: null },
  delivery: { avizaceRequired: true, windowFrom: null, windowTo: null, ...stops },
});

describe("what a quote's price covers", () => {
  it("its level, a load up to its own, its extras", () => {
    expect(quoteBookingRefusal(quote(), booking())).toBeNull();
    expect(quoteBookingRefusal(quote(), { ...booking(), serviceLevel: "D1" })).toBeNull();
    expect(quoteBookingRefusal(quote(), { ...booking(), serviceLevel: "D2" })).toBe("Quote Q1 is priced for +1 working day: book it at that level, or price it from the tariff, or quote it again");
    expect(quoteBookingRefusal(quote(), booking({ ldm: 2.4, weightKg: 1600 }))).toBe(
      "The load is more than Quote Q1 was priced for: loading metres 2.4 m (quoted 2 m), weight 1600 kg (quoted 1500 kg) - price it from the tariff, or quote it again",
    );
    expect(quoteBookingRefusal(quote(), booking({}, { windowFrom: "2026-11-30T08:00" }))).toBe("Quote Q1 does not include a time window: price it from the tariff, or quote it again");
    // An extra the quote sold and the booking leaves out is no reason to refuse.
    expect(quoteBookingRefusal(quote(), booking({}, { avizaceRequired: false }))).toBeNull();
    expect(bookingExtras(booking({ tailLift: true }))).toMatchObject({ tailLift: true, avizace: true, timeWindow: false });
  });

  it("carries a manager's approval of the quote's margin when the booking's is the same or better", () => {
    const approved = quote({}, { marginApproval: { byUserId: "u", byName: "boss", at: "2026-10-10T10:00:00Z", reason: "Strategic", marginCzk: 500 } });
    expect(carriedApproval(approved, 500, ["booker"])).toEqual({ byUserId: "u", byName: "boss", at: "2026-10-10T10:00:00Z", reason: "Approved on quote Q1: Strategic", marginCzk: 500 });
    expect(carriedApproval(approved, 499, ["booker"])).toBeNull();
    expect(carriedApproval(quote(), 900, ["booker"])).toBeNull();
    expect(carriedApproval(approved, null, ["booker"])).toBeNull();
  });

  it("does not carry the approval of who booked or planned the trip, nor one that names nobody (Test Council S8-03)", () => {
    const by = (byUserId: unknown) => quote({}, { marginApproval: { byUserId, byName: "boss", at: "2026-10-10T10:00:00Z", reason: "Strategic", marginCzk: 500 } });
    // The approver booked it himself
    expect(carriedApproval(by("u"), 500, ["u"])).toBeNull();
    // The approver planned the live trip
    expect(carriedApproval(by("u"), 500, ["booker", "u"])).toBeNull();
    // No trip yet, or people not known: another manager's approval carries
    expect(carriedApproval(by("u"), 500, ["booker", undefined])?.byUserId).toBe("u");
    expect(carriedApproval(by("u"), 500, [null, null])?.byUserId).toBe("u");
    // Nobody can tell whose it is
    expect(carriedApproval(by(""), 500, ["booker"])).toBeNull();
    expect(carriedApproval(by(undefined), 500, [null])).toBeNull();
  });
});
