import { describe, expect, it } from "vitest";
import {
  NOT_KEPT,
  REMOVED,
  changedFieldsText,
  consignmentWithoutContacts,
  contactsShown,
  driverValuesNotKept,
  holdsContacts,
  lastRetentionRun,
  monthsBefore,
  returnedWithoutContact,
  scrubbedAdviceText,
  scrubbedPayload,
} from "../lib/retention";

// How long Trucking keeps personal data (Owl Council 3, C9 · D29 (a)).

const stop = (over: Record<string, unknown> = {}) => ({ name: "Alfa", city: "Praha", contactName: "Jan Novák", contactPhone: "+420 777 000 111", ...over });

describe("the periods", () => {
  it("counts calendar months back, the last day of a shorter month", () => {
    expect(monthsBefore(new Date("2026-11-27T10:00:00Z"), 12).toISOString()).toBe("2025-11-27T10:00:00.000Z");
    expect(monthsBefore(new Date("2026-11-27T10:00:00Z"), 6).toISOString()).toBe("2026-05-27T10:00:00.000Z");
    expect(monthsBefore(new Date("2026-03-31T08:00:00Z"), 1).toISOString()).toBe("2026-02-28T08:00:00.000Z");
  });

  it("shows the haulier the stop contacts until 14 days after the delivery, never once cancelled", () => {
    const now = new Date("2026-11-27T12:00:00Z");
    expect(contactsShown({ deliveredAt: null, cancelledAt: null }, now)).toBe(true);
    expect(contactsShown({ deliveredAt: new Date("2026-11-14T12:00:01Z"), cancelledAt: null }, now)).toBe(true);
    expect(contactsShown({ deliveredAt: new Date("2026-11-13T12:00:00Z"), cancelledAt: null }, now)).toBe(false);
    expect(contactsShown({ deliveredAt: null, cancelledAt: new Date("2026-11-27T11:00:00Z") }, now)).toBe(false);
  });
});

describe("taking the contacts out", () => {
  it("clears the stops' and the delivery notice's contacts and keeps the rest", () => {
    const c = { pickup: stop(), delivery: stop({ contactName: "Eva" }), avizace: { at: "x", by: "Petr", channel: "PHONE" as const, contact: "Eva Malá", agreedFrom: null, agreedTo: null, note: "gate 3" } };
    expect(holdsContacts(c)).toBe(true);
    const out = consignmentWithoutContacts(c);
    expect(out.pickup).toEqual({ name: "Alfa", city: "Praha", contactName: "", contactPhone: "" });
    expect(out.avizace).toMatchObject({ contact: "", note: "gate 3", by: "Petr" });
    expect(holdsContacts(out)).toBe(false);
    expect(c.pickup.contactName).toBe("Jan Novák");
  });

  it("keeps 'the driver changed' in the history, not the name or phone (C9)", () => {
    const changes = { tractorPlate: { before: "1AB", after: "2CD" }, driverName: { before: "", after: "Petr" }, driverPhone: { before: "", after: "+420 601" } };
    expect(driverValuesNotKept(changes)).toEqual({ tractorPlate: { before: "1AB", after: "2CD" }, driverName: { before: NOT_KEPT, after: NOT_KEPT }, driverPhone: { before: NOT_KEPT, after: NOT_KEPT } });
    expect(changedFieldsText(Object.keys(changes))).toBe("tractorPlate, driver");
  });

  it("takes driver values, stop contacts and the delivery notice's contact out of a history entry, its summary too", () => {
    expect(scrubbedPayload("trip_updated", { changes: { driverName: { before: "", after: "Petr" }, driverPhone: { before: NOT_KEPT, after: NOT_KEPT } }, summary: "Trip L1: changed driverName" })).toEqual({
      changes: { driverName: { before: "", after: REMOVED }, driverPhone: { before: NOT_KEPT, after: NOT_KEPT } },
      summary: "Trip L1: changed driverName",
    });
    expect(scrubbedPayload("consignment_updated", { changes: { pickup: { before: stop(), after: stop({ city: "Brno" }) } } })).toEqual({
      changes: { pickup: { before: stop({ contactName: "", contactPhone: "" }), after: stop({ city: "Brno", contactName: "", contactPhone: "" }) } },
    });
    expect(
      scrubbedPayload("avizace_recorded", {
        changes: { avizace: { before: null, after: { channel: "PHONE", contact: "Eva Malá" } } },
        summary: "Delivery notice given by phone to Eva Malá, window 7 Nov 2026, 08:00–10:00",
      }),
    ).toEqual({ changes: { avizace: { before: null, after: { channel: "PHONE", contact: "" } } }, summary: "Delivery notice given by phone, window 7 Nov 2026, 08:00–10:00" });
  });

  it("takes the consignee's contact out of a return to the sender, on the booking and in a history entry that carries it", () => {
    const returned = { at: "2026-01-05T10:00:00Z", by: "Jana", reason: "Refused", delivery: stop() };
    expect(returnedWithoutContact(returned as never)).toEqual({ ...returned, delivery: stop({ contactName: "", contactPhone: "" }) });
    expect(returnedWithoutContact(null)).toBeNull();
    expect(scrubbedPayload("consignment_updated", { changes: { returned: { before: null, after: returned } } })).toEqual({
      changes: { returned: { before: null, after: { ...returned, delivery: stop({ contactName: "", contactPhone: "" }) } } },
    });
  });

  it("leaves an entry with nothing personal alone", () => {
    expect(scrubbedPayload("trip_updated", { changes: { tractorPlate: { before: "1AB", after: "2CD" } }, summary: "Trip L1: changed tractorPlate" })).toBeNull();
    expect(scrubbedPayload("transport_order_sent", { changes: {}, summary: "Sent" })).toBeNull();
  });

  it("takes who was told out of the text of a delivery notice (Trucking's own copy; since Test Council S10-09 the job is no longer sent the name)", () => {
    expect(scrubbedAdviceText("By phone to Eva Malá, window 7 Nov 2026, 08:00–10:00")).toBe("By phone, window 7 Nov 2026, 08:00–10:00");
    expect(scrubbedAdviceText("By e-mail to eva@alfa.cz")).toBe("By e-mail");
    expect(scrubbedAdviceText("By phone")).toBeNull();
  });
});

describe("the last run the Settings card shows", () => {
  const run = (at: string, by = "the daily job") => ({ at, by });

  it("reads the run's own record, a run recorded on the settings row before it, the later of the two, or none", () => {
    expect(lastRetentionRun(null, null)).toBeNull();
    expect(lastRetentionRun(run("2026-11-30T09:00:00Z", "Jana"), null)).toEqual(run("2026-11-30T09:00:00Z", "Jana"));
    expect(lastRetentionRun(undefined, run("2026-10-01T03:00:00Z"))).toEqual(run("2026-10-01T03:00:00Z"));
    expect(lastRetentionRun(run("2026-11-30T09:00:00Z", "Jana"), run("2026-10-01T03:00:00Z"))).toEqual(run("2026-11-30T09:00:00Z", "Jana"));
    expect(lastRetentionRun(run("2026-09-01T03:00:00Z"), run("2026-10-01T03:00:00Z", "old"))).toEqual(run("2026-10-01T03:00:00Z", "old"));
  });
});
