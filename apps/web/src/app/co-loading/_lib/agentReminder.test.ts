import { describe, expect, it } from "vitest";
import type { AgentQueueShipment } from "@/hooks/useCoLoadingServices";
import { remindedOf, reminderDraft, reminderMailto, REMINDER_TEXT_MAX, waitsFor } from "./agentReminder";

const TODAY = "2026-12-31";
const s = (more: Partial<AgentQueueShipment> = {}) => ({ id: "1", jobNumber: "CZ1", houseBolNumber: "", shipper: "Tools", consignee: "Trade", status: "waiting_box", receivedOn: null, sailing: null, hold: null, ...more }) as AgentQueueShipment;
const box = (cutoffDate: string) => ({ id: "b", name: "WEEK 2", stage: "open", cutoffDate, departureDate: null });
const service = { id: "s1", name: "Shanghai LCL" };
const draft = (list: AgentQueueShipment[]) => reminderDraft(list, service, "Jana", "https://app.example", TODAY);

describe("our reminder to the handling agent (Council Outlay 18, T4)", () => {
  it("is of cargo not received, in no box, on hold, or past its cut-off and not loaded", () => {
    expect(waitsFor(s(), TODAY)).toBe("receive");
    expect(waitsFor(s({ receivedOn: "2026-12-30" }), TODAY)).toBe("box");
    expect(waitsFor(s({ hold: { reason: "shipper", note: "", at: "" } }), TODAY)).toBe("hold");
    expect(waitsFor(s({ status: "in_box", sailing: box("2026-12-29") }), TODAY)).toBe("cutoff");
    expect(waitsFor(s({ status: "in_box", sailing: box("2027-01-10") }), TODAY)).toBeNull();
    for (const status of ["loaded", "short_shipped", "sailed", "cancelled"] as const) expect(waitsFor(s({ status }), TODAY)).toBeNull();
  });

  it("lists the shipments by what they wait for, with the link to the service in the portal", () => {
    const { subject, text } = draft([s({ receivedOn: "2026-12-05", houseBolNumber: "H1" }), s({ id: "2", jobNumber: "CZ2" }), s({ id: "3", jobNumber: "CZ3", status: "loaded" })]);
    expect(subject).toBe("Reminder: 2 shipments on Shanghai LCL");
    expect(text).toContain("Not marked as received in your warehouse:\n- CZ2, Tools → Trade\n\nReceived, in no box yet:\n- CZ1, HBL H1, Tools → Trade, received 5 Dec 2026\n");
    expect(text).not.toContain("CZ3");
    expect(text).toContain("https://app.example/co-loading/agent?service=s1");
    expect(text.endsWith("Thank you\nJana")).toBe(true);
  });

  it("stays within what is taken, however many wait, and says how many are left out", () => {
    const { text } = draft(Array.from({ length: 200 }, (_, i) => s({ id: `${i}`, jobNumber: `CZ0000000${i}`, houseBolNumber: "HBL-1234567890", shipper: "x".repeat(200), consignee: "y".repeat(200), hold: { reason: "other", note: "z".repeat(300), at: "" } })));
    expect(text).toContain("And 160 more");
    expect(text.length).toBeLessThanOrEqual(REMINDER_TEXT_MAX);
  });

  it("opens the mail program with the text, or without it when the link would be too long", () => {
    expect(reminderMailto(["a@b.example", "c@d.example"], "Hi", "Text")).toEqual({ href: "mailto:a@b.example,c@d.example?subject=Hi&body=Text", whole: true });
    const long = reminderMailto([], "Hi", "x".repeat(3000));
    expect(long).toEqual({ href: "mailto:?subject=Hi", whole: false });
  });

  it("says beside a shipment who reminded last, and how often", () => {
    const day = (at: string) => at.slice(0, 10);
    const reminders = [{ at: "2026-12-31T08:00:00Z", byName: "Jana", shipmentIds: ["1"] }, { at: "2026-12-29T08:00:00Z", byName: "Petr", shipmentIds: ["1", "2"] }];
    expect(remindedOf("1", reminders, day)).toBe("Reminded 2026-12-31 by Jana · 2 times in 30 days");
    expect(remindedOf("2", reminders, day)).toBe("Reminded 2026-12-29 by Petr");
    expect(remindedOf("3", reminders, day)).toBeNull();
  });
});
