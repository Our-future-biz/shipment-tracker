import { describe, expect, it } from "vitest";
import { acrossMonthsText, jobDelivery } from "../lib/jobDelivery";

// The job's delivery date (Owl Council 3, F6 · S7).
describe("the job's delivery date", () => {
  const at = (iso: string) => new Date(iso);
  it("is the last delivery's Prague day once every live consignment is delivered", () => {
    expect(jobDelivery([{ deliveredAt: at("2026-10-15T08:00:00Z"), cancelledAt: null }, { deliveredAt: null, cancelledAt: null }])).toEqual({ date: null, months: ["2026-10"] });
    expect(jobDelivery([{ deliveredAt: at("2026-10-15T08:00:00Z"), cancelledAt: null }, { deliveredAt: at("2026-10-16T22:30:00Z"), cancelledAt: null }])).toEqual({ date: "2026-10-17", months: ["2026-10"] });
    // A cancelled one does not count; none live, no date.
    expect(jobDelivery([{ deliveredAt: at("2026-10-15T08:00:00Z"), cancelledAt: null }, { deliveredAt: null, cancelledAt: at("2026-10-14T08:00:00Z") }]).date).toBe("2026-10-15");
    expect(jobDelivery([{ deliveredAt: null, cancelledAt: at("2026-10-14T08:00:00Z") }]).date).toBeNull();
  });

  it("knows the months the deliveries fall in, and says so", () => {
    const j = jobDelivery([{ deliveredAt: at("2026-10-31T20:00:00Z"), cancelledAt: null }, { deliveredAt: at("2026-10-31T23:30:00Z"), cancelledAt: null }]);
    expect(j).toEqual({ date: "2026-11-01", months: ["2026-10", "2026-11"] });
    expect(acrossMonthsText("CZROAD1", j.months)).toBe(
      "Job CZROAD1 was delivered in October 2026 and November 2026: its delivery date - and the invoice's tax date - is the last delivery's; invoice each month's deliveries apart if the customer or the books need it",
    );
  });
});
