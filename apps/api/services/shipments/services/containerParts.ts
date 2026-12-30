import { normalizeContainerNumber } from "../lib/cargoProjection";
import { containerPart, type ContainerPart } from "../lib/coLoadingMasterJob";
import { cargoDimensionRepository } from "../repositories/cargoDimension.repository";
import { cargoItemRepository } from "../repositories/cargoItem.repository";
import { containerRepository } from "../repositories/container.repository";

/**
 * The shipments on more than one of a Master Job's containers, with what of each is in which (lib containerPart): a
 * manifest counts such a shipment with that container's figures only. By container number; one with no number yet, or
 * that the shipment does not carry, gives none.
 */
export async function containerPartsOf(containers: readonly { containerNumber: string; shipmentIds: readonly string[] }[], companyId: string): Promise<({ shipmentId: string } & ContainerPart)[][]> {
  const all = containers.flatMap((c) => [...new Set(c.shipmentIds)]);
  const split = [...new Set(all.filter((id, i) => all.indexOf(id) !== i))];
  if (split.length === 0) return containers.map(() => []);
  const [boxes, items, dimensions] = await Promise.all([
    containerRepository.listByShipmentIds(split, companyId),
    cargoItemRepository.listByShipmentIds(split, companyId),
    cargoDimensionRepository.listByShipmentIds(split, companyId),
  ]);
  return containers.map((c) => {
    const number = normalizeContainerNumber(c.containerNumber);
    return split.flatMap((shipmentId) => {
      if (!number || !c.shipmentIds.includes(shipmentId)) return [];
      const box = boxes.find((b) => b.shipmentId === shipmentId && normalizeContainerNumber(b.containerNumber) === number);
      if (!box) return [];
      const inBox = <T extends { containerId: string | null }>(lines: readonly T[]) => lines.filter((l) => l.containerId === box.id);
      return [{ shipmentId, ...containerPart(box, inBox(items), inBox(dimensions)) }];
    });
  });
}
