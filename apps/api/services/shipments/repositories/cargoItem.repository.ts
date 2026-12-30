import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { TenantRepository } from "../../../lib/db/repository";
import { db, type Tx } from "../db/db";
import { cargoItemTable, type CargoItemRecord } from "../schemas/cargoItem.schema";
import type { CargoItemLine } from "../interfaces/interfaces";

class CargoItemRepository extends TenantRepository<typeof cargoItemTable> {
  constructor() {
    super(db, cargoItemTable, "cargo_item");
  }

  async listByShipmentId(shipmentId: string, companyId: string, tx: Tx | typeof db = db): Promise<CargoItemRecord[]> {
    return this.listByShipmentIds([shipmentId], companyId, tx);
  }

  async listByShipmentIds(shipmentIds: string[], companyId: string, tx: Tx | typeof db = db): Promise<CargoItemRecord[]> {
    if (shipmentIds.length === 0) return [];
    return tx
      .select()
      .from(cargoItemTable)
      .where(
        and(
          eq(cargoItemTable.companyId, companyId),
          inArray(cargoItemTable.shipmentId, shipmentIds),
          isNull(cargoItemTable.deletedAt),
        ),
      )
      .orderBy(asc(cargoItemTable.position), asc(cargoItemTable.createdAt));
  }

  // Lines of containers about to be removed become shipment-level lines (kept, not cascaded).
  async detachFromContainers(shipmentId: string, companyId: string, containerIds: string[], tx: Tx | typeof db = db): Promise<string[]> {
    if (containerIds.length === 0) return [];
    const rows = await tx
      .update(cargoItemTable)
      .set({ containerId: null })
      .where(and(eq(cargoItemTable.companyId, companyId), eq(cargoItemTable.shipmentId, shipmentId), inArray(cargoItemTable.containerId, containerIds)))
      .returning({ id: cargoItemTable.id });
    return rows.map((r) => r.id);
  }

  /** These lines of the shipment onto one of its containers: those of a container another one came in place of. */
  async attachToContainer(shipmentId: string, companyId: string, ids: string[], containerId: string, tx: Tx | typeof db = db): Promise<void> {
    if (ids.length === 0) return;
    await tx
      .update(cargoItemTable)
      .set({ containerId })
      .where(and(eq(cargoItemTable.companyId, companyId), eq(cargoItemTable.shipmentId, shipmentId), inArray(cargoItemTable.id, ids)));
  }

  // The one-container rule: lines of the shipment without a container move to its only one.
  async assignLooseToContainer(shipmentId: string, companyId: string, containerId: string, tx: Tx | typeof db = db): Promise<void> {
    await tx
      .update(cargoItemTable)
      .set({ containerId })
      .where(and(eq(cargoItemTable.companyId, companyId), eq(cargoItemTable.shipmentId, shipmentId), isNull(cargoItemTable.containerId)));
  }

  // Replace-all: cargo lines are edited as one list and nothing references their
  // ids, so drop the shipment's rows and insert the provided set. `position`
  // preserves list order.
  async replaceForShipment(shipmentId: string, companyId: string, lines: CargoItemLine[], tx: Tx | typeof db = db): Promise<void> {
    await tx
      .delete(cargoItemTable)
      .where(and(eq(cargoItemTable.companyId, companyId), eq(cargoItemTable.shipmentId, shipmentId)));
    if (lines.length === 0) return;
    await tx.insert(cargoItemTable).values(
      lines.map((l, i) => ({
        companyId,
        shipmentId,
        containerId: l.containerId || null,
        position: i,
        cargoDescription: l.cargoDescription,
        hsCode: l.hsCode,
        pieces: l.pieces,
        packageType: l.packageType,
        grossWeight: l.grossWeight,
        commercialInvoiceValue: l.commercialInvoiceValue,
        currency: l.currency,
      })),
    );
  }
}

export const cargoItemRepository = new CargoItemRepository();
