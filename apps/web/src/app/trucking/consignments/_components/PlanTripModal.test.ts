import { describe, expect, it } from "vitest";
import type { ConsignmentDetail } from "@/hooks/useTruckingConsignments";
import { planRateRequest } from "./PlanTripModal";

// The hauliers' prices in the Plan trip dialog are asked the way the server prices the trip it saves.
describe("the Plan trip dialog's rate request", () => {
  const stop = (avizaceRequired: boolean) => ({ postcode: "11000", avizaceRequired, windowFrom: null, windowTo: null });
  const c = (pickupNotice: boolean, deliveryNotice: boolean) =>
    ({
      customerId: "cust",
      serviceLevel: "D1",
      pickupDate: "2026-12-01",
      pickup: stop(pickupNotice),
      delivery: { ...stop(deliveryNotice), postcode: "60200" },
      load: { pieces: 1, palletPlaces: 2, ldm: 0.8, weightKg: 500, cbm: 1, adr: false, tailLift: false, b2c: false, nonStackable: false },
    }) as unknown as ConsignmentDetail;

  it("asks for the delivery notice of the delivery stop only: a pick-up contact adds no surcharge (Test Council S12-09)", () => {
    expect(planRateRequest(c(true, false)).extras.avizace).toBe(false);
    expect(planRateRequest(c(false, true)).extras.avizace).toBe(true);
    expect(planRateRequest(c(true, true)).extras.avizace).toBe(true);
  });

  it("names the consignment's own level and asks for it even when switched off since, as the server's Plan trip prices it", () => {
    const req = planRateRequest(c(false, false));
    expect(req.serviceLevels).toEqual(["D1"]);
    expect(req.offeredOnly).toBeUndefined();
  });
});
