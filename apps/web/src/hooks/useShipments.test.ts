import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { buildRowData, changesCustomerOf, getFieldValue, heldTo, invalidateAfterMasterJobLink, invalidateAfterShipmentUpdate, invalidateShipmentDerivedViews, refreshShipmentCopies, relinkCargo, type ShipmentItem } from "./useShipments";

/** The keys a write marked stale, as the query client was asked. */
function invalidatedBy(write: (queryClient: QueryClient) => unknown): unknown[] {
  const queryClient = new QueryClient();
  const invalidate = vi.spyOn(queryClient, "invalidateQueries").mockResolvedValue();
  write(queryClient);
  return invalidate.mock.calls.map(([filters]) => filters?.queryKey);
}

describe("the value a customs save is held to (CU30 #58)", () => {
  const job = { id: "j1", customsProcedure: "T1", customsOffice: "CZ100000" } as unknown as ShipmentItem;
  it("is what the user saw, an empty field as empty text", () => {
    expect(heldTo("mrn", "26CZ51000012345678", "", job)).toEqual({ mrn: "" });
    expect(heldTo("customsStatus", "Under Customs Clearance", "Paperwork Verified", job)).toEqual({ customsStatus: "Paperwork Verified" });
  });
  it("is the Customs Office too when leaving T1 clears it", () => {
    expect(heldTo("customsProcedure", "IM4", "T1", job)).toEqual({ customsProcedure: "T1", customsOffice: "CZ100000" });
    expect(heldTo("customsProcedure", "T1", "IM4", job)).toEqual({ customsProcedure: "IM4" });
  });
  it("is nothing for the fields of the other departments, saved as before", () => {
    expect(heldTo("shipper", "Alfa", "Beta", job)).toBeUndefined();
    expect(heldTo("status", "Arrived [IMP]", "", job)).toBeUndefined();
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

  it("a date, direction or department that chooses the rates: the job's ČNB rates, asked for before the save (SHP-1403)", () => {
    const stale = (data: Parameters<typeof invalidateAfterShipmentUpdate>[1]) => invalidatedBy((queryClient) => invalidateAfterShipmentUpdate(queryClient, data));
    expect(stale({ actualArrival: "2026-12-10" })).toContainEqual(["fx", "job"]);
    expect(stale({ department: "Road Department" })).toContainEqual(["fx", "job"]);
    expect(stale({ vessel: "MSC ANNA" })).not.toContainEqual(["fx", "job"]);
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
