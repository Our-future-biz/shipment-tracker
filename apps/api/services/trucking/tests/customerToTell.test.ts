import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import type { PromiseChange } from "../interfaces/interfaces";
import { consignmentSignals, recordFacts, type SignalConsignment, type SignalException, type SignalFacts } from "../lib/consignmentSignals";

// Owl Council 4, step 6: what the customer is still to be told (K17) and a missed delivery slot (K16). Wed 18 Nov 2026,
// 11:00 Prague unless a test says otherwise; Tue 17 Nov is a public holiday.

const at = (ymd: string, time = "10:00") => new Date(`${ymd}T${time}:00+01:00`);
const NOW = at("2026-11-18", "11:00");
const facts = (over: Partial<SignalFacts> = {}): SignalFacts =>
  ({ status: "PICKED_UP", scope: "FTL", pickupDate: "2026-11-16", promisedDate: "2026-11-25", cancelledAt: null, confirmedAt: at("2026-11-13"), pickedUpAt: at("2026-11-16"), deliveredAt: null, podReceivedAt: null, readyToBillAt: null, orderSentAt: at("2026-11-13"), tripRejectedAt: null, ...over }) as SignalFacts;
const signal = (kind: "customer_untold" | "slot_missed" | "delivery_unstamped" | "late", c: SignalFacts, now = NOW) =>
  consignmentSignals(c, { today: new Date(now.getTime() + 3_600_000).toISOString().slice(0, 10), now, holidays: [] }).find((s) => s.kind === kind);
const said = (...args: Parameters<typeof signal>) => {
  const s = signal(...args);
  return s && `${s.urgent ? "urgent" : "attention"}: ${s.text}`;
};
const exception = (id: string, over: Partial<SignalException> = {}): SignalException => ({ id, kind: "DAMAGE", failedReason: null, decision: "PENDING", description: "", waitingMinutes: null, createdAt: at("2026-11-18"), decidedAt: null, closedAt: null, ...over });
const failed = (id: string, over: Partial<SignalException> = {}) => exception(id, { kind: "FAILED_DELIVERY", failedReason: "ABSENT", ...over });

describe("what the customer is to be told (K17)", () => {
  const untold = (over: Partial<SignalFacts>, now?: Date) => said("customer_untold", facts(over), now);

  it("is a late delivery: at once, and urgent from the next working day", () => {
    expect(untold({ promisedDate: "2026-11-18" })).toBeUndefined();
    expect(untold({ promisedDate: "2026-11-18" }, at("2026-11-19"))).toBe("attention: Customer not told: Late, promised Wed 18.11.");
    expect(untold({ promisedDate: "2026-11-18" }, at("2026-11-20"))).toMatch(/^urgent/);
    // Late on Saturday: somebody can tell them on Monday at the latest.
    expect(untold({ promisedDate: "2026-11-20" }, at("2026-11-22"))).toMatch(/^attention/);
    expect(untold({ promisedDate: "2026-11-20" }, at("2026-11-23"))).toMatch(/^urgent/);
    // An Express hour is missed the same day.
    expect(untold({ promisedDate: "2026-11-18", promisedTime: "10:00" })).toBe("attention: Customer not told: Late, promised Wed 18.11. by 10:00");
    expect(untold({ promisedDate: "2026-11-18", promisedTime: "10:00" }, at("2026-11-19"))).toMatch(/^urgent/);
  });

  it("is a failed delivery, damage, a shortage or a refusal while the exception is open, not the rest", () => {
    expect(untold({ exceptions: [failed("f"), exception("d"), exception("s", { kind: "SHORTAGE" })] })).toBe("attention: Customer not told: Failed delivery: Nobody there; Damage; Shortage");
    expect(untold({ exceptions: [exception("d"), exception("d2")] })).toBe("attention: Customer not told: Damage (2)");
    expect(untold({ exceptions: [exception("d", { createdAt: at("2026-11-16") })] })).toMatch(/^urgent/);
    expect(untold({ exceptions: [exception("w", { kind: "WAITING_TIME" }), exception("o", { kind: "OVERAGE" }), exception("c", { closedAt: NOW })] })).toBeUndefined();
  });

  it("is said of a late one that failed once, as the failure", () => {
    expect(untold({ promisedDate: "2026-11-16", exceptions: [failed("f")] })).toBe("attention: Customer not told: Failed delivery: Nobody there");
    expect(untold({ promisedDate: "2026-11-16", exceptions: [failed("f")], customerTold: [{ key: "exception:f", text: "", at: "", by: "" }] })).toBeUndefined();
  });

  it("after the delivery is no more the lateness or the failure, still the damage and the refusal", () => {
    const deliveredAt = at("2026-11-18");
    expect(untold({ deliveredAt, promisedDate: "2026-11-16", exceptions: [failed("f")] })).toBeUndefined();
    expect(untold({ deliveredAt, exceptions: [exception("d"), failed("r", { failedReason: "REFUSED_DAMAGED" })] })).toMatch(/Damage; Failed delivery: Refused — damaged$/);
    expect(untold({ cancelledAt: NOW, exceptions: [exception("d")] })).toBeUndefined();
  });

  it("stops once told, of that one only: a new promise missed too is asked about again", () => {
    const late = signal("customer_untold", facts({ promisedDate: "2026-11-16", exceptions: [exception("d")] }))!;
    expect(late.tell!.map((t) => t.key)).toEqual(["late:2026-11-16", "exception:d"]);
    const customerTold = [{ ...late.tell![0]!, at: NOW.toISOString(), by: "Jana" }];
    expect(untold({ promisedDate: "2026-11-16", exceptions: [exception("d")], customerTold })).toBe("attention: Customer not told: Damage");
    expect(untold({ promisedDate: "2026-11-16", customerTold })).toBeUndefined();
    expect(untold({ promisedDate: "2026-11-18", customerTold }, at("2026-11-19"))).toMatch(/Late, promised Wed 18\.11\.$/);
  });
});

describe("a missed delivery slot (K16)", () => {
  const slot = (from: string | null, to: string, agreedAt: string | null = null) => ({ from: from && at("2026-11-18", from).toISOString(), to: at("2026-11-18", to).toISOString(), agreedAt });
  const missed = (over: Partial<SignalFacts>, now?: Date) => said("slot_missed", facts({ deliverySlot: slot("08:00", "10:30"), ...over }), now);

  it("needs attention when the slot ends, and is urgent after an hour, whatever the promised day is", () => {
    expect(missed({}, at("2026-11-18", "10:29"))).toBeUndefined();
    expect(missed({})).toBe("attention: Delivery slot missed: booked for today 08:00–10:30, no delivery stamped");
    expect(missed({}, at("2026-11-18", "11:30"))).toMatch(/^urgent/);
    expect(missed({ deliverySlot: slot(null, "10:30", at("2026-11-16").toISOString()) }, at("2026-11-19"))).toBe("urgent: Delivery slot missed: agreed Wed 18.11. by 10:30, no delivery stamped");
  });

  it("is not said once the truck arrived, it was delivered, the goods go back, or a delivery failed", () => {
    expect(missed({ arrivedAtDelivery: at("2026-11-18", "10:40").toISOString() })).toBeUndefined();
    expect(missed({ deliveredAt: NOW })).toBeUndefined();
    expect(missed({ returning: true })).toBeUndefined();
    expect(missed({ exceptions: [failed("f")] })).toBeUndefined();
  });

  it("gives way to a newer arrangement, and to the late signal", () => {
    const moved = (time: string): PromiseChange[] => [{ at: at("2026-11-18", time).toISOString(), by: "Jana", from: "2026-11-18", fromTime: null, to: "2026-11-25", toTime: null, reason: "No truck", toldAt: null, toldBy: null }];
    expect(missed({ promiseChanges: moved("07:00") })).toBeUndefined();
    expect(missed({ redeliveryAt: NOW })).toBeUndefined();
    // Agreed with the consignee after the move: that slot holds.
    expect(missed({ promiseChanges: moved("07:00"), deliverySlot: slot("08:00", "10:30", at("2026-11-18", "07:30").toISOString()) })).toMatch(/^attention/);
    const late = facts({ promisedDate: "2026-11-16", deliverySlot: slot("08:00", "10:30") });
    expect([said("slot_missed", late), said("late", late)]).toEqual([undefined, expect.stringMatching(/^urgent/)]);
  });

  it("is not asked about twice in the afternoon", () => {
    const today = { promisedDate: "2026-11-18" };
    expect(signal("delivery_unstamped", facts(today), at("2026-11-18", "15:30"))).toBeDefined();
    expect(signal("delivery_unstamped", facts({ ...today, deliverySlot: slot("08:00", "10:30") }), at("2026-11-18", "15:30"))).toBeUndefined();
  });

  it("is the window agreed in the delivery notice, else the booking's; one with no end is not watched", () => {
    const of = (delivery: object, avizace: object | null = null) => recordFacts({ delivery, avizace } as unknown as SignalConsignment, null).deliverySlot;
    expect(of({ windowFrom: "a", windowTo: "b" })).toEqual({ from: "a", to: "b", agreedAt: null });
    expect(of({ windowFrom: "a", windowTo: "b" }, { at: "x", agreedFrom: null, agreedTo: null })).toEqual({ from: "a", to: "b", agreedAt: null });
    expect(of({ windowFrom: "a", windowTo: "b" }, { at: "x", agreedFrom: "c", agreedTo: "d" })).toEqual({ from: "c", to: "d", agreedAt: "x" });
    expect(of({ windowFrom: "a", windowTo: null })).toBeNull();
  });
});
