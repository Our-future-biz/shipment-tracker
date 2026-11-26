import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { gateMovementRepository } from "../repositories/gateMovement.repository";
import { gateExceptionRepository } from "../repositories/gateException.repository";
import { warehouseSwitchService } from "../services/warehouseSwitch.service";
import { warehouseStates, type ShipmentWarehouseState } from "../services/warehouseState";

interface WarehouseStatesRequest {
  /** The shipments asked about; ids that are not uuids are left out. */
  shipmentIds: string[] & MaxLen<2000>;
}

interface WarehouseStatesResponse {
  /** One line per shipment that has a live gate record; the others have none. */
  states: ShipmentWarehouseState[];
  /** The company works in Warehouse Concept (switched, and its cut-over day has come): only then is this its real warehouse. */
  switched: boolean;
}

// Internal API of the warehouse for Co-Loading (Owl Council 2, T14): where each shipment's cargo
// stands - expected, at the gate, received, short, released - read from its live gate record.
// READ ONLY. The company is the caller's, never the request's.
export const _internalWarehouseStates = api(
  { expose: false, auth: true, method: "POST", path: "/internal/warehouse-concept/states" },
  async ({ shipmentIds }: WarehouseStatesRequest): Promise<WarehouseStatesResponse> => {
    const { companyID } = getAuthData()!;
    const [rows, switched] = await Promise.all([gateMovementRepository.listForShipments(shipmentIds, companyID), warehouseSwitchService.switched(companyID)]);
    const exceptions = await gateExceptionRepository.listForMovements(rows.map((r) => r.id), companyID);
    const short = new Map<string, number>();
    for (const e of exceptions) if (e.type === "Short" && e.status === "open") short.set(e.movementId, (short.get(e.movementId) ?? 0) + (e.pieces || 0));
    return { states: warehouseStates(rows.map((r) => ({ ...r, ref: r.positionRef || r.gateRef })), short), switched };
  },
);
