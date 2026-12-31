import { adrOf } from "../lib/boxUtilization";
import { normalizeContainerNumber } from "../lib/cargoProjection";
import { containerPart, type ContainerPart } from "../lib/coLoadingMasterJob";
import { cargoDimensionRepository } from "../repositories/cargoDimension.repository";
import { cargoItemRepository } from "../repositories/cargoItem.repository";
import { containerRepository } from "../repositories/container.repository";

/**
 * The shipments on more than one of a Master Job's containers, with what of each is in which (lib containerPart): a
 * manifest counts such a shipment with that container's figures only. By container number; one with no number yet, or
 * that the shipment does not carry, gives none. `adr`: the dangerous goods in it, none too; left out when that is not
 * known, and the manifest marks the shipment on each of them then. Known only while every dangerous line says what it is
 * (one with a packing group or a limited quantity alone does not) and is in one of these containers.
 */
export async function containerPartsOf(containers: readonly { containerNumber: string; shipmentIds: readonly string[] }[], companyId: string): Promise<({ shipmentId: string; adr?: string[] } & ContainerPart)[][]> {
  const all = containers.flatMap((c) => [...new Set(c.shipmentIds)]);
  const split = [...new Set(all.filter((id, i) => all.indexOf(id) !== i))];
  if (split.length === 0) return containers.map(() => []);
  const [boxes, items, dimensions] = await Promise.all([
    containerRepository.listByShipmentIds(split, companyId),
    cargoItemRepository.listByShipmentIds(split, companyId),
    cargoDimensionRepository.listByShipmentIds(split, companyId),
  ]);
  const boxOf = (shipmentId: string, c: { containerNumber: string; shipmentIds: readonly string[] }) => {
    const number = normalizeContainerNumber(c.containerNumber);
    return number && c.shipmentIds.includes(shipmentId) ? boxes.find((b) => b.shipmentId === shipmentId && normalizeContainerNumber(b.containerNumber) === number) : undefined;
  };
  const goodsKnown = new Set(
    split.filter((shipmentId) => {
      const listed = new Set(containers.flatMap((c) => boxOf(shipmentId, c)?.id ?? []));
      const dangerous = dimensions.filter((d) => d.shipmentId === shipmentId && (adrOf([d]).length > 0 || !!d.adrPackingGroup || d.adrLimitedQuantity));
      return dangerous.length > 0 && dangerous.every((d) => adrOf([d]).length > 0 && !!d.containerId && listed.has(d.containerId));
    }),
  );
  return containers.map((c) =>
    split.flatMap((shipmentId) => {
      const box = boxOf(shipmentId, c);
      if (!box) return [];
      const inBox = <T extends { containerId: string | null }>(lines: readonly T[]) => lines.filter((l) => l.containerId === box.id);
      return [{ shipmentId, ...containerPart(box, inBox(items), inBox(dimensions)), ...(goodsKnown.has(shipmentId) ? { adr: adrOf(inBox(dimensions)) } : {}) }];
    }),
  );
}
