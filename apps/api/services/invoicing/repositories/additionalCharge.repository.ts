import { and, asc, eq, isNull } from "drizzle-orm";
import { TenantRepository, updatable, type InsertForCompany } from "../../../lib/db/repository";
import { db } from "../db/db";
import {
  invoiceAdditionalChargeTable as t,
  type InvoiceAdditionalChargeRecord,
} from "../schemas/invoiceAdditionalCharge.schema";
import { billingCurrencyLock } from "./billingCurrencyLock.repository";

type Reader = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

class AdditionalChargeRepository extends TenantRepository<typeof t> {
  constructor() {
    super(db, t, "invoice_additional_charge");
  }

  async listByShipmentId(shipmentId: string, companyId: string, reader: Reader = db): Promise<InvoiceAdditionalChargeRecord[]> {
    return reader
      .select()
      .from(t)
      .where(and(eq(t.companyId, companyId), eq(t.shipmentId, shipmentId), isNull(t.deletedAt)))
      .orderBy(asc(t.sortOrder));
  }

  /** A new charge, under the shipment's billing-currency lock (shared): a currency following a new customer waits for it. */
  async addCharge(companyId: string, values: InsertForCompany<typeof t>): Promise<InvoiceAdditionalChargeRecord> {
    return db.transaction(async (tx) => {
      await billingCurrencyLock(tx, companyId, values.shipmentId, "shared");
      const [row] = await tx.insert(t).values({ ...values, companyId }).returning();
      return row!;
    });
  }

  /** Changes a live charge of this shipment; null, with nothing written, when it is another shipment's (fault 90). */
  async updateCharge(id: string, companyId: string, shipmentId: string, data: Partial<InsertForCompany<typeof t>>): Promise<InvoiceAdditionalChargeRecord | null> {
    const [row] = await this.db
      .update(t)
      .set({ ...updatable(data), updatedAt: new Date() })
      .where(and(eq(t.id, id), eq(t.companyId, companyId), eq(t.shipmentId, shipmentId), isNull(t.deletedAt)))
      .returning();
    return row ?? null;
  }

  async softDeleteForShipment(shipmentId: string, companyId: string): Promise<void> {
    await this.db
      .update(t)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(t.companyId, companyId), eq(t.shipmentId, shipmentId), isNull(t.deletedAt)));
  }
}

export const additionalChargeRepository = new AdditionalChargeRepository();
