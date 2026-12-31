import { describe, expect, it } from "vitest";
import { truckingDeleteRefusal, truckingHoldRefusal, type HeldConsignment } from "../lib/truckingHold";

// TRC-2676 / TRC-2678: Trucking does not hear a job's cancel or a new customer, so Shipments refuses
// them while a consignment of the job is still in work there.
const alfa = (ref: string): HeldConsignment => ({ ref, customerId: "alfa", customerName: "Alfa s.r.o." });
const none = { cancelling: false, customerChanging: false, newCustomerId: "alfa" };

describe("a job's cancel or new customer, held by Trucking's consignments", () => {
  it("lets anything through when Trucking has none in work", () => {
    expect(truckingHoldRefusal({ cancelling: true, customerChanging: true, newCustomerId: "gama" }, [])).toBeNull();
  });

  it("refuses a cancel, naming the consignment or consignments to cancel first", () => {
    expect(truckingHoldRefusal({ ...none, cancelling: true }, [alfa("TCZ2026000048")])).toBe("Cancel consignment TCZ2026000048 in Trucking first: it is still in work on this job");
    expect(truckingHoldRefusal({ ...none, cancelling: true }, [alfa("TCZ2026000048"), alfa("TCZ2026000049")])).toBe(
      "Cancel consignments TCZ2026000048, TCZ2026000049 in Trucking first: they are still in work on this job",
    );
  });

  it("refuses another customer while a consignment is for the old one, not one already for the new one", () => {
    const change = { cancelling: false, customerChanging: true, newCustomerId: "gama" };
    expect(truckingHoldRefusal(change, [alfa("TCZ2026000043")])).toBe(
      "Consignment TCZ2026000043 in Trucking is for Alfa s.r.o.: cancel it in Trucking first, then change the job's customer",
    );
    expect(truckingHoldRefusal({ ...change, newCustomerId: null }, [alfa("TCZ1"), alfa("TCZ2")])).toBe(
      "Consignments TCZ1, TCZ2 in Trucking are for Alfa s.r.o.: cancel them in Trucking first, then change the job's customer",
    );
    expect(truckingHoldRefusal({ ...change, newCustomerId: "alfa" }, [alfa("TCZ1")])).toBeNull();
  });

  // A delivered consignment not billed yet would be billed at the old customer's price: it holds a new customer, not a cancel.
  it("holds a new customer, not a cancel, while a consignment is delivered and not billed yet", () => {
    const delivered = { ...alfa("TCZ2026000050"), delivered: true };
    expect(truckingHoldRefusal({ ...none, cancelling: true }, [delivered])).toBeNull();
    expect(truckingHoldRefusal({ ...none, cancelling: true }, [delivered, alfa("TCZ2026000051")])).toBe("Cancel consignment TCZ2026000051 in Trucking first: it is still in work on this job");
    const change = { cancelling: false, customerChanging: true, newCustomerId: "gama" };
    expect(truckingHoldRefusal(change, [delivered])).toBe(
      "Consignment TCZ2026000050 in Trucking is for Alfa s.r.o., delivered and not billed yet: finish its POD check in Trucking so it is Ready to bill, then change the job's customer",
    );
    expect(truckingHoldRefusal(change, [alfa("TCZ1"), delivered, { ...alfa("TCZ3"), delivered: true }])).toBe(
      "Trucking still bills this job to Alfa s.r.o.: consignment TCZ1 is in work (cancel it in Trucking) and consignments TCZ2026000050, TCZ3 are delivered and not billed yet (finish their POD checks in Trucking so they are Ready to bill) - then change the job's customer",
    );
  });

  // Deleted, the job has nothing to bill a delivered consignment to; cancelled, it still has.
  it("refuses a delete while a consignment is in work, or delivered and not billed yet", () => {
    const delivered = { ...alfa("TCZ2026000050"), delivered: true };
    expect(truckingDeleteRefusal([])).toBeNull();
    expect(truckingDeleteRefusal([alfa("TCZ1")])).toBe("Cancel consignment TCZ1 in Trucking first: it is still in work on this job");
    expect(truckingDeleteRefusal([delivered])).toBe("Consignment TCZ2026000050 in Trucking is delivered and not billed yet: finish its POD check in Trucking so it is Ready to bill first");
    expect(truckingDeleteRefusal([alfa("TCZ1"), delivered, { ...alfa("TCZ3"), delivered: true }])).toBe(
      "Cancel consignment TCZ1 in Trucking first: it is still in work on this job. Consignments TCZ2026000050, TCZ3 in Trucking are delivered and not billed yet: finish their POD checks in Trucking so they are Ready to bill first",
    );
  });

  it("asks nothing of a write that neither cancels nor changes the customer", () => {
    expect(truckingHoldRefusal(none, [alfa("TCZ1")])).toBeNull();
  });
});
