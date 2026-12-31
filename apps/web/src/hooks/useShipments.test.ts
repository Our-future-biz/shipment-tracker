import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { APIError, ErrCode, api } from "@/lib/api";
import { customerShipmentFinancialsKeys } from "./useCustomerShipmentFinancials";
import { invoicingKeys } from "./useInvoicing";
import { buildRowData, changesCustomerOf, getFieldValue, heldTo, invalidateAfterMasterJobLink, invalidateAfterShipmentUpdate, invalidateShipmentDerivedViews, refreshShipmentCopies, relinkCargo, takeOffMasterJob, type ShipmentItem } from "./useShipments";

/** The keys a write marked stale, as the query client was asked. */
function invalidatedBy(write: (queryClient: QueryClient) => unknown): unknown[] {
  const queryClient = new QueryClient();
  const invalidate = vi.spyOn(queryClient, "invalidateQueries").mockResolvedValue();
  write(queryClient);
  return invalidate.mock.calls.map(([filters]) => filters?.queryKey);
}

describe("the value a save is held to (CU30 #58, SH31-1213)", () => {
  const job = { id: "j1", customsProcedure: "T1", customsOffice: "CZ100000" } as unknown as ShipmentItem;
  it("is what the user saw, an empty field as empty text", () => {
    expect(heldTo("mrn", "26CZ51000012345678", "", job)).toEqual({ mrn: "" });
    expect(heldTo("customsStatus", "Under Customs Clearance", "Paperwork Verified", job)).toEqual({ customsStatus: "Paperwork Verified" });
  });
  it("is the Customs Office too when leaving T1 clears it", () => {
    expect(heldTo("customsProcedure", "IM4", "T1", job)).toEqual({ customsProcedure: "T1", customsOffice: "CZ100000" });
    expect(heldTo("customsProcedure", "T1", "IM4", job)).toEqual({ customsProcedure: "IM4" });
  });
  it("is the same for every other field, also when the shipment was read again while it was open", () => {
    expect(heldTo("vessel", "MINE", "OLD", { ...job, vessel: "COLLEAGUE" } as ShipmentItem)).toEqual({ vessel: "OLD" });
    expect(heldTo("estimatedArrival", "2027-01-20", "", { ...job, estimatedArrival: null } as unknown as ShipmentItem)).toEqual({ estimatedArrival: "" });
  });
  it("is the day and the time of a date kept with one", () => {
    const closing = { ...job, closingDate: "2027-01-15", closingTime: "10:00" } as ShipmentItem;
    expect(heldTo("closingDate", "2027-01-16", "2027-01-15 10:00", closing)).toEqual({ closingDate: "2027-01-15", closingTime: "10:00" });
    expect(heldTo("closingDate", "2027-01-16", "2027-01-14", closing)).toEqual({ closingDate: "2027-01-14", closingTime: "" });
  });
  it("is the link of a picked contact, whose name may be corrected in the Customer Database; the name while there is none", () => {
    const linked = { ...job, customerPic: "Jan", customerPicContactId: "p1" } as ShipmentItem;
    expect(heldTo("customerPic", "Eva", "Jan", linked, { customerPicContactId: "p2" })).toEqual({ customerPicContactId: "p1" });
    expect(heldTo("customerPic", "Eva", "Jan", { ...linked, customerPicContactId: null } as ShipmentItem, { customerPicContactId: "p2" })).toEqual({ customerPicContactId: "", customerPic: "Jan" });
  });
  it("is the reason of an earlier cancel too when a cancel writes one", () => {
    const job2 = { ...job, status: "Arrived [IMP]", cancelReason: "first" } as ShipmentItem;
    expect(heldTo("status", "Cancelled Shipment", "Arrived [IMP]", job2, { status: "Cancelled Shipment", cancelReason: "second" })).toEqual({ status: "Arrived [IMP]", cancelReason: "first" });
  });
});

describe("what a shipment write leaves stale", () => {
  it("an edit: the Invoicing queue too, which lists the jobs with their status, customer and dates", () => {
    const keys = invalidatedBy((queryClient) => invalidateAfterShipmentUpdate(queryClient, { status: "Arrived [IMP]" }));
    expect(keys).toEqual(expect.arrayContaining([["shipments"], ["invoice-queue"]]));
    // the Import Instructions only when the direction changes: only an import has them
    expect(keys).not.toContainEqual(["import-instructions"]);
    expect(invalidatedBy((queryClient) => invalidateAfterShipmentUpdate(queryClient, { tradeDirection: "Import" }))).toContainEqual(["import-instructions"]);
  });

  it("an edit: the master jobs marked stale, and read again on screen when the containers change (MJ30-1162)", () => {
    const masterJobs = (data: Parameters<typeof invalidateAfterShipmentUpdate>[1]) => {
      const queryClient = new QueryClient();
      const invalidate = vi.spyOn(queryClient, "invalidateQueries").mockResolvedValue();
      invalidateAfterShipmentUpdate(queryClient, data);
      return invalidate.mock.calls.map(([filters]) => filters).find((f) => f?.queryKey?.[0] === "master-jobs");
    };
    expect(masterJobs({ customer: "Alfa" })).toEqual({ queryKey: ["master-jobs"], refetchType: "none" });
    expect(masterJobs({ containers: [] })).toEqual({ queryKey: ["master-jobs"], refetchType: "active" });
  });

  it("a date, direction or department that chooses the rates: the job's ČNB rates, asked for before the save (SHP-1403), a first read still under way dropped (SH31-2128)", async () => {
    const stale = async (data: Parameters<typeof invalidateAfterShipmentUpdate>[1]) => {
      const queryClient = new QueryClient();
      const invalidate = vi.spyOn(queryClient, "invalidateQueries").mockResolvedValue();
      const underWay = queryClient.fetchQuery({ queryKey: ["fx", "job", "j1"], queryFn: () => new Promise<string>(() => undefined) }).then(
        () => false,
        () => true,
      );
      invalidateAfterShipmentUpdate(queryClient, data);
      const dropped = await Promise.race([underWay, new Promise((done) => setTimeout(() => done(false), 20))]);
      await new Promise((done) => setTimeout(done));
      return { dropped, keys: invalidate.mock.calls.map(([filters]) => filters?.queryKey) };
    };
    for (const data of [{ actualArrival: "2026-12-10" }, { department: "Road Department" }]) {
      const { dropped, keys } = await stale(data);
      expect(dropped).toBe(true);
      expect(keys).toContainEqual(["fx", "job"]);
    }
    const { dropped, keys } = await stale({ vessel: "MSC ANNA" });
    expect(dropped).toBe(false);
    expect(keys).not.toContainEqual(["fx", "job"]);
  });

  it("any edit, a tracking date too: the claims, whose time limits run from the delivery (system-31 fault 50)", () => {
    expect(invalidatedBy((queryClient) => invalidateAfterShipmentUpdate(queryClient, { actualDeliveryDate: "2026-12-10" }))).toContainEqual(["shipment-claims"]);
    expect(invalidatedBy((queryClient) => invalidateShipmentDerivedViews(queryClient))).toContainEqual(["shipment-claims"]);
  });

  it("a new customer: the costs with their billing currency, and the invoice preview (OR30-1488)", () => {
    const keys = invalidatedBy((queryClient) => invalidateAfterShipmentUpdate(queryClient, { customer: "Alfa", customerId: "c1" }));
    expect(keys).toEqual(expect.arrayContaining([["invoicing"], ["invoice-preview"]]));
    expect(invalidatedBy((queryClient) => invalidateAfterShipmentUpdate(queryClient, { status: "Arrived [IMP]" }))).not.toContainEqual(["invoicing"]);
  });

  it("a pending write moves the customer only of its own shipment", () => {
    expect(changesCustomerOf("j1", { id: "j1", data: { customerId: "c1" } })).toBe(true);
    expect(changesCustomerOf("j1", { id: "j2", data: { customerId: "c1" } })).toBe(false);
    expect(changesCustomerOf("j1", { id: "j1", data: { shipper: "Alfa" } })).toBe(false);
    expect(changesCustomerOf("j1", undefined)).toBe(false);
  });

  it("an edit: Co-Loading marked stale, and read again on screen when it moves a box (cargo, status)", () => {
    const coLoading = (data: Parameters<typeof invalidateAfterShipmentUpdate>[1]) => {
      const queryClient = new QueryClient();
      const invalidate = vi.spyOn(queryClient, "invalidateQueries").mockResolvedValue();
      invalidateAfterShipmentUpdate(queryClient, data);
      return invalidate.mock.calls.map(([filters]) => filters).find((f) => f?.queryKey?.[0] === "co-loading-services");
    };
    expect(coLoading({ status: "Cancelled" })).toEqual({ queryKey: ["co-loading-services"], refetchType: "active" });
    expect(coLoading({ totalWeightTons: "2.5" })).toEqual({ queryKey: ["co-loading-services"], refetchType: "active" });
    expect(coLoading({ cargoDimensions: [] })).toEqual({ queryKey: ["co-loading-services"], refetchType: "active" });
    // Any other field: only marked stale, so a cell edit on a service's grid does not read every box again.
    expect(coLoading({ shipper: "Alfa" })).toEqual({ queryKey: ["co-loading-services"], refetchType: "none" });
  });

  it("a link to a master job or off one: the master jobs' list, houses and tracking, with the shipments", () => {
    expect(invalidatedBy(invalidateAfterMasterJobLink)).toEqual(expect.arrayContaining([["shipments"], ["master-jobs"], ["master-job-tracking"]]));
  });

  it("a link to a master job or off one: the job's Buying and Profit too, in the list and on its page, as its share of the costs comes and goes", () => {
    expect(invalidatedBy(invalidateAfterMasterJobLink)).toEqual(expect.arrayContaining([[...customerShipmentFinancialsKeys.all], [...invoicingKeys.all]]));
  });

  it("a link to a master job or off one: the Invoicing queue and the invoice preview too, only marked stale when asked so", () => {
    expect(invalidatedBy(invalidateAfterMasterJobLink)).toEqual(expect.arrayContaining([["invoice-queue"], ["invoice-preview"]]));
    const queryClient = new QueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries").mockResolvedValue();
    void invalidateAfterMasterJobLink(queryClient, "none");
    expect(invalidate.mock.calls.every(([filters]) => filters?.refetchType === "none")).toBe(true);
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the Co-Loading sailing a job is on (Council Outlay 14, A1)", () => {
  const onSailing = { id: "j1", jobNumber: "CZLCL00000001", status: "Booking Confirmed", sailing: { id: "s1", serviceId: "svc", name: "WEEK 51" } } as unknown as ShipmentItem;
  const onNone = { id: "j2", jobNumber: "CZLCL00000002", sailing: null } as unknown as ShipmentItem;

  it("shows the sailing's name in its cell, nothing for a job on none", () => {
    expect(getFieldValue(onSailing, "sailing")).toBe("WEEK 51");
    expect(getFieldValue(onNone, "sailing")).toBe("");
    expect(getFieldValue({ id: "j3" } as unknown as ShipmentItem, "sailing")).toBe("");
  });

  it("hands automations and conditional formatting the sailing's name, not its ids as JSON", () => {
    expect(buildRowData(onSailing).sailing).toBe("WEEK 51");
    expect(buildRowData(onNone).sailing).toBe("");
    // The other fields as before.
    expect(buildRowData(onSailing).status).toBe("Booking Confirmed");
  });
});

describe("refreshShipmentCopies", () => {
  it("marks the shipments stale at once and reads the shown ones again once the server has rewritten them", () => {
    vi.useFakeTimers();
    const queryClient = new QueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries").mockResolvedValue();

    refreshShipmentCopies(queryClient, 1000);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["shipments"], refetchType: "none" });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["customer-shipments"], refetchType: "none" });
    const marked = invalidate.mock.calls.length;

    vi.advanceTimersByTime(999);
    expect(invalidate).toHaveBeenCalledTimes(marked);
    vi.advanceTimersByTime(1);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["shipments"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["customer-shipments"] });
    expect(invalidate).toHaveBeenCalledTimes(marked * 2);
  });
});

describe("relinkCargo", () => {
  const line = (containerId: string | null) => ({ containerId, cargoDescription: containerId ?? "loose" });

  it("drops the lines of a container removed from several", () => {
    expect(relinkCargo([line("a"), line("b"), line(null)], [{ id: "a" }, { id: "b" }], [{ id: "a" }, { id: "c" }])).toEqual([line("a"), line(null)]);
  });
  it("gives every line to the one container left", () => {
    expect(relinkCargo([line("a"), line(null)], [{ id: "a" }, { id: "b" }], [{ id: "a" }])).toEqual([line("a"), { ...line(null), containerId: "a" }]);
  });
  it("keeps the cargo of the only container: on its replacement, or without a container", () => {
    expect(relinkCargo([line("a")], [{ id: "a" }], [{ id: "x" }])).toEqual([{ ...line("a"), containerId: "x" }]);
    expect(relinkCargo([line("a")], [{ id: "a" }], [{ id: "x" }, { id: "y" }])).toEqual([{ ...line("a"), containerId: null }]);
    expect(relinkCargo([line("a")], [{ id: "a" }], [])).toEqual([{ ...line("a"), containerId: null }]);
  });
  it("leaves the lines alone when the only container stays and another is added", () => {
    const lines = [line("a"), line(null)];
    expect(relinkCargo(lines, [{ id: "a" }], [{ id: "a" }, { id: "b" }])).toEqual(lines);
  });
});

// Faults 4 and 41 of the MJ31 run: "remove" took the shipment off whatever master job it was on by then.
describe("taking a shipment off the master job it is shown on", () => {
  afterEach(() => vi.restoreAllMocks());
  const now = (masterJobId: string | null) => ({ shipment: { id: "s1", masterJobId } as ShipmentItem });
  const lost = new TypeError("Failed to fetch");

  it("names that master job to the server, and nothing when the card knew none", async () => {
    const unlink = vi.spyOn(api.shipments, "shipmentUnlinkMasterJob").mockResolvedValue(now(null));
    await takeOffMasterJob({ shipmentId: "s1", masterJobId: "m1" });
    await takeOffMasterJob({ shipmentId: "s1", masterJobId: null });
    expect(unlink.mock.calls).toEqual([["s1", { masterJobId: "m1" }], ["s1", {}]]);
  });

  it("with the answer lost it looks: done when the shipment is off that one", async () => {
    vi.spyOn(api.shipments, "shipmentUnlinkMasterJob").mockRejectedValue(lost);
    const read = vi.spyOn(api.shipments, "shipmentGet").mockResolvedValue(now(null));
    await expect(takeOffMasterJob({ shipmentId: "s1", masterJobId: "m1" })).resolves.toEqual(now(null));
    read.mockResolvedValue(now("m1"));
    await expect(takeOffMasterJob({ shipmentId: "s1", masterJobId: "m1" })).rejects.toBe(lost);
  });

  it("a refusal is said, not looked into", async () => {
    const refusal = new APIError(409, { code: ErrCode.Aborted, message: "CZLCL1 was put on MCZ2 meanwhile" });
    vi.spyOn(api.shipments, "shipmentUnlinkMasterJob").mockRejectedValue(refusal);
    const read = vi.spyOn(api.shipments, "shipmentGet");
    await expect(takeOffMasterJob({ shipmentId: "s1", masterJobId: "m1" })).rejects.toBe(refusal);
    expect(read).not.toHaveBeenCalled();
  });
});
