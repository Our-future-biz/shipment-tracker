// The linked shipment's customs procedure for the "differs from shipment" mark by a gate record's Customs procedure
// (mock test WHC-2420). The record keeps its own procedure - never copied again (Test Council S3-Q2) - and History tells
// only what a Refresh found, so a procedure changed in Shipments alone showed no mark: the gate keeps the shipment's
// procedure as it last read it (shipmentCustomsMode: the shipment follow, Refresh, the import) and answers it from the row.

import type { GateCustomsMode } from "../interfaces/gate.interfaces";
import { CUSTOMS_MODES } from "./customs";
import { isDomestic } from "./direction";

/**
 * The gate's customs procedure for a shipment's own (its customsProcedure: "T1", "t2l", "" …): the matching mode, SCP
 * when none matches - as a record made from the shipment takes it (gateFieldsFromShipment). Pure.
 */
export function customsModeOf(procedure: string | null | undefined): GateCustomsMode {
  const p = (procedure ?? "").trim().toLowerCase();
  return CUSTOMS_MODES.find((m) => m.toLowerCase() === p) ?? "SCP";
}

/** Whether the mark applies: a record linked to a shipment, not Domestic cargo (no procedure to compare). */
export const comparesShipmentProcedure = (m: { shipmentId: string | null; handling: string }): boolean => !!m.shipmentId && !isDomestic(m.handling);
