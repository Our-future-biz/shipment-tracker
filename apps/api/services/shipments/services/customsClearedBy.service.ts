import { isUuid } from "../../../lib/uuid";
import { userNames } from "../../../lib/userNames";
import { withSuperadminNames } from "../../../lib/superadminNames";
import type { CustomsClearedBy } from "../interfaces/interfaces";
import { shipmentAuditRepository } from "../repositories/shipmentAudit.repository";

/** The customs status a shipment's "cleared" is told by. */
export const CUSTOMS_CLEARED = "Customs Cleared/Released";

const NOBODY: CustomsClearedBy = { name: "", at: null };

/**
 * The name behind a shipment's "cleared", for Warehouse's customs follow (Owl Council 2, C3): the newest change
 * of its customs status in its history, only when that change set it to Customs Cleared/Released - a status cleared
 * once and changed since is no clearance. Nobody when its history does not say, or the shipment is not the company's.
 */
export async function customsClearedBy(companyId: string, shipmentId: string): Promise<CustomsClearedBy> {
  if (!isUuid(shipmentId)) return NOBODY;
  const [last] = await shipmentAuditRepository.latestByShipmentIds(companyId, [{ fields: ["customsStatus"], shipmentIds: [shipmentId] }]);
  if (!last || last.newValue !== CUSTOMS_CLEARED) return NOBODY;
  return { name: (await withSuperadminNames(await userNames(), [last.userId])).get(last.userId) ?? "", at: last.changedAt.toISOString() };
}
