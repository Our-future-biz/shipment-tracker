import { gateMovementRepository } from "../repositories/gateMovement.repository";
import { warehouseSectionRepository } from "../repositories/warehouseSection.repository";
import { warehouseTaskRepository } from "../repositories/warehouseTask.repository";
import { pickupPlate } from "./pickupPlates";

/** A job whose live pick-up is the Warehouse's, with its plate ("" when the Warehouse has none). */
export interface PickupJobPlate {
  shipmentId: string;
  licensePlate: string;
}

class PickupPlatesService {
  /**
   * The shipments of `shipmentIds` that have a live Warehouse position (not a truck reference), the
   * same rule as the job's Warehouse tab (pickupHome), each with its plate (pickupPlate): the
   * normal Warehouse's pick-up of those jobs no longer feeds the License Plate (mock council C2).
   * Shipments with no Warehouse position are left out.
   */
  async forShipments(shipmentIds: string[], companyId: string): Promise<PickupJobPlate[]> {
    const positions = await warehouseTaskRepository.listPositionsForShipments(shipmentIds, companyId);
    const ids = [...new Set(positions.map((p) => p.shipmentId).filter((id): id is string => !!id))];
    if (!ids.length) return [];
    const [sections, records] = await Promise.all([
      warehouseSectionRepository.findPickupForShipments(ids, companyId),
      gateMovementRepository.listForShipments(ids, companyId),
    ]);
    const pickupOf = new Map(sections.map((s) => [s.shipmentId, s.data]));
    return ids.map((shipmentId) => ({
      shipmentId,
      licensePlate: pickupPlate(
        pickupOf.get(shipmentId),
        records.filter((m) => m.shipmentId === shipmentId),
      ),
    }));
  }
}

export const pickupPlatesService = new PickupPlatesService();
