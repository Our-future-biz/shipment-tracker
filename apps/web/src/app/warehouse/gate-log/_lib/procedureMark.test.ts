import { describe, expect, it } from "vitest";
import { shipmentProcedureDiffering } from "./procedureMark";

const created = { kind: "created", label: "Created from shipment SEA1 as WCZ1", at: "2026-12-01T08:00:00Z", detail: "Import · LCL consolidation · T1" };
const changed = (to: string, at: string) => ({ kind: "customsEdited", label: `Customs procedure: ${to}`, at, detail: "was T1 · reason: TEST" });
const base = { shipmentId: "s1", handling: "Import", customsMode: "T1", events: [created] };

// Mock-test run 15 Dec, WHC-2420: a manager changed T1 to SCP and no mark showed.
describe("shipmentProcedureDiffering", () => {
  it("no mark while the record keeps the shipment's procedure", () => {
    expect(shipmentProcedureDiffering(base)).toBeNull();
  });

  it("marks a procedure a manager changed away from the shipment's", () => {
    expect(shipmentProcedureDiffering({ ...base, customsMode: "SCP", events: [created, changed("SCP", "2026-12-02T08:00:00Z")] })).toEqual({ mode: "T1", exact: false });
  });

  it("a refresh that reports the difference keeps the mark, with the shipment's procedure it read", () => {
    const refresh = {
      kind: "refreshedFromShipment",
      label: "Refreshed from shipment: no changes",
      at: "2026-12-03T08:00:00Z",
      detail: "kept (differs from shipment) — customs procedure: gate SCP, shipment RDT (a manager changes it here, with a reason)",
    };
    expect(shipmentProcedureDiffering({ ...base, customsMode: "SCP", events: [created, changed("SCP", "2026-12-02T08:00:00Z"), refresh] })).toEqual({ mode: "RDT", exact: false });
  });

  it("a refresh that kept no procedure found them the same: no mark", () => {
    const refresh = { kind: "refreshedFromShipment", label: "Refreshed from shipment: no changes", at: "2026-12-03T08:00:00Z" };
    expect(shipmentProcedureDiffering({ ...base, customsMode: "SCP", events: [created, changed("SCP", "2026-12-02T08:00:00Z"), refresh] })).toBeNull();
  });

  it("no mark without a shipment, on a Domestic record, or when the shipment's procedure was never read", () => {
    expect(shipmentProcedureDiffering({ ...base, shipmentId: null, customsMode: "SCP" })).toBeNull();
    expect(shipmentProcedureDiffering({ ...base, handling: "Domestic", customsMode: "SCP" })).toBeNull();
    expect(shipmentProcedureDiffering({ ...base, customsMode: "SCP", events: [] })).toBeNull();
  });

  it("uses the shipment's procedure the server read now, though History never saw it change", () => {
    // Shipments changed only the procedure (T1 -> T2L): History still says T1 = the record's, yet the mark shows.
    expect(shipmentProcedureDiffering({ ...base, shipmentCustomsMode: "T2L" })).toEqual({ mode: "T2L", exact: true });
    // ... and once Shipments is back on the record's procedure, History's older difference no longer marks it.
    expect(shipmentProcedureDiffering({ ...base, customsMode: "SCP", shipmentCustomsMode: "SCP", events: [created, changed("SCP", "2026-12-02T08:00:00Z")] })).toBeNull();
  });

  it("falls back to History when the server could not read the shipment (null) or sent no field", () => {
    const events = [created, changed("SCP", "2026-12-02T08:00:00Z")];
    expect(shipmentProcedureDiffering({ ...base, customsMode: "SCP", events, shipmentCustomsMode: null })).toEqual({ mode: "T1", exact: false });
    expect(shipmentProcedureDiffering({ ...base, customsMode: "SCP", events })).toEqual({ mode: "T1", exact: false });
  });

  it("no mark on a Domestic or unlinked record even with a procedure sent", () => {
    expect(shipmentProcedureDiffering({ ...base, handling: "Domestic", shipmentCustomsMode: "T1", customsMode: "SCP" })).toBeNull();
    expect(shipmentProcedureDiffering({ ...base, shipmentId: null, shipmentCustomsMode: "T1", customsMode: "SCP" })).toBeNull();
  });
});
