// What a warehouse account may do inside Warehouse (Test Council S4-Q1, answer b). The web
// showed the hand floor mode only, and Settings → Users told admins the role "sees no jobs, prices
// or customers" - but the server let the role do all a plain user may: tick "Charges" or "Storage
// settled" as invoiced, send supplier e-mails, edit the bonded register, stock lines and zones,
// remove positions, and read the charges to bill with their prices. Here is the list of what floor
// mode itself calls - stamps, receipt, tally, re-weigh, exceptions, photos, the PIN check, the stock
// count and the reads those screens need; Warehouse's guard refuses the role everything
// else. By the endpoint's name, so an endpoint added later is closed to the role until it is named
// here. Pure, so it is tested without the Encore runtime (lib/tests/warehouseFloor.test.ts checks
// that each name is a real endpoint of the module).

import { WAREHOUSE_ROLE } from "./warehouseRole";

/** The endpoints of Warehouse a warehouse account reaches: what floor mode calls. */
export const WAREHOUSE_FLOOR_ENDPOINTS: readonly string[] = [
  // The worklist and one record, with the follow that keeps its customs facts fresh.
  "gateMovementList",
  "gateMovementGet",
  "gateMovementFollow",
  // Stamps (gate-in … gate-out, with the hand-over) and the receipt of a position.
  "gateMovementStamp",
  "gateMovementReceipt",
  // The condition survey, exceptions, photos and the re-weigh.
  "gateMovementSaveSurvey",
  "gateExceptionCreate",
  "gateFileList",
  "gateFileUpload",
  "gateFileContent",
  "gateMovementReweigh",
  // An unannounced truck at the gate (walk-in; owner decision D3). Only the walk-in: the full create stays closed.
  "gateMovementWalkIn",
  // The pick-up PIN is checked at the gate.
  "gateMovementVerifyPin",
  // The phone tells the server it discarded a queued write.
  "gateMovementFloorWriteLost",
  // One container: its stripping tally, stuffed marks, stamps and the customs step before stripping.
  "warehouseContainerGet",
  "warehouseContainerTally",
  "warehouseContainerSetStuffed",
  "warehouseContainerStamp",
  "warehouseContainerCustomsUnload",
  // The loading plan of the box being stuffed, to read only (Council Outlay 19, W7): nothing else of the planner.
  "warehouseContainerLoadingPlan",
  // The stock count: the zones to count, the counts, scanning and finishing one.
  "warehouseZoneList",
  "stockCountList",
  "stockCountStart",
  "stockCountGet",
  "stockCountScan",
  "stockCountFinish",
];

export const WAREHOUSE_FLOOR_REFUSAL = "A warehouse account works in floor mode only.";

/**
 * Why a call to one of Warehouse's endpoints is refused for a warehouse account, or null.
 * Only that role is held: everybody else goes on to the endpoint's own rules, as before. A call
 * whose endpoint is not known is refused, never let through.
 */
export function warehouseFloorRefusal(role: string | null | undefined, endpoint: string | null | undefined): string | null {
  if (role !== WAREHOUSE_ROLE) return null;
  return endpoint && WAREHOUSE_FLOOR_ENDPOINTS.includes(endpoint) ? null : WAREHOUSE_FLOOR_REFUSAL;
}

/**
 * Whether the caller's own reads of the job go as the company's service identity (Test Council
 * S4-15 / X-09): Shipments refuses a warehouse account, so its re-weigh was compared with the gate
 * record's own copy and its follow of the job's customs facts was skipped. Everybody else reads as
 * themselves, as before.
 */
export const readsJobAsService = (role: string | null | undefined): boolean => role === WAREHOUSE_ROLE;
