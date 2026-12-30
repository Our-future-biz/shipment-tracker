import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { TenantRepository } from "../../../lib/db/repository";
import { db, type Tx } from "../db/db";
import { cargoDimensionTable, type CargoDimensionRecord } from "../schemas/cargoDimension.schema";
import type { CargoDimensionLine } from "../interfaces/interfaces";

class CargoDimensionRepository extends TenantRepository<typeof cargoDimensionTable> {
  constructor() {
    super(db, cargoDimensionTable, "cargo_dimension");
  }

  async listByShipmentId(shipmentId: string, companyId: string, tx: Tx | typeof db = db): Promise<CargoDimensionRecord[]> {
    return this.listByShipmentIds([shipmentId], companyId, tx);
  }

  async listByShipmentIds(shipmentIds: string[], companyId: string, tx: Tx | typeof db = db): Promise<CargoDimensionRecord[]> {
    if (shipmentIds.length === 0) return [];
    return tx
      .select()
      .from(cargoDimensionTable)
      .where(
        and(
          eq(cargoDimensionTable.companyId, companyId),
          inArray(cargoDimensionTable.shipmentId, shipmentIds),
          isNull(cargoDimensionTable.deletedAt),
        ),
      )
      .orderBy(asc(cargoDimensionTable.position), asc(cargoDimensionTable.createdAt));
  }

  // Lines of containers about to be removed become shipment-level lines (kept, not cascaded).
  async detachFromContainers(shipmentId: string, companyId: string, containerIds: string[], tx: Tx | typeof db = db): Promise<string[]> {
    if (containerIds.length === 0) return [];
    const rows = await tx
      .update(cargoDimensionTable)
      .set({ containerId: null })
      .where(and(eq(cargoDimensionTable.companyId, companyId), eq(cargoDimensionTable.shipmentId, shipmentId), inArray(cargoDimensionTable.containerId, containerIds)))
      .returning({ id: cargoDimensionTable.id });
    return rows.map((r) => r.id);
  }

  /** These lines of the shipment onto one of its containers: those of a container another one came in place of. */
  async attachToContainer(shipmentId: string, companyId: string, ids: string[], containerId: string, tx: Tx | typeof db = db): Promise<void> {
    if (ids.length === 0) return;
    await tx
      .update(cargoDimensionTable)
      .set({ containerId })
      .where(and(eq(cargoDimensionTable.companyId, companyId), eq(cargoDimensionTable.shipmentId, shipmentId), inArray(cargoDimensionTable.id, ids)));
  }

  // The one-container rule: lines of the shipment without a container move to its only one.
  async assignLooseToContainer(shipmentId: string, companyId: string, containerId: string, tx: Tx | typeof db = db): Promise<void> {
    await tx
      .update(cargoDimensionTable)
      .set({ containerId })
      .where(and(eq(cargoDimensionTable.companyId, companyId), eq(cargoDimensionTable.shipmentId, shipmentId), isNull(cargoDimensionTable.containerId)));
  }

  // Replace-all: dimension lines are edited as one list and nothing references
  // their ids, so drop the shipment's rows and insert the provided set.
  async replaceForShipment(shipmentId: string, companyId: string, lines: CargoDimensionLine[], tx: Tx | typeof db = db): Promise<void> {
    await tx
      .delete(cargoDimensionTable)
      .where(and(eq(cargoDimensionTable.companyId, companyId), eq(cargoDimensionTable.shipmentId, shipmentId)));
    if (lines.length === 0) return;
    await tx.insert(cargoDimensionTable).values(
      lines.map((l, i) => ({
        companyId,
        shipmentId,
        containerId: l.containerId || null,
        position: i,
        pieces: l.pieces,
        lengthCm: l.lengthCm,
        widthCm: l.widthCm,
        heightCm: l.heightCm,
        dimensionUnit: l.dimensionUnit === "in" ? "in" : "cm",
        weightPerPcKg: l.weightPerPcKg,
        // As the write normalised it (normalizeCargoDimension): "" beside all three sizes.
        volumePerPcM3: l.volumePerPcM3 ?? "",
        packageType: l.packageType,
        stackable: l.stackable,
        palletType: l.palletType ?? null,
        adrUn: l.adrUn ?? null,
        adrClass: l.adrClass ?? null,
        adrPackingGroup: l.adrPackingGroup ?? null,
        adrLimitedQuantity: l.adrLimitedQuantity ?? false,
      })),
    );
  }
}

export const cargoDimensionRepository = new CargoDimensionRepository();
