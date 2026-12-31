import { and, asc, eq, isNull, ne, sql, desc } from "drizzle-orm";
import { containsAllWords } from "../../../lib/db/textSearch";
import { TenantRepository, type InsertForCompany } from "../../../lib/db/repository";
import { db } from "../db/db";
import { billingCurrencyLock } from "./billingCurrencyLock.repository";
import { invoiceNumberKey } from "../lib/invoiceLines";
import {
  customsInvoiceLineTable,
  customsInvoiceTable,
  type CustomsInvoiceLineRecord,
  type CustomsInvoiceRecord,
  type NewCustomsInvoiceLineRecord,
} from "../schemas/customsInvoice.schema";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Reader = typeof db | Tx;

/** What a customs invoice keeps from the moment it has its number: the currency and the rate its total was issued at. */
export type CustomsInvoiceRate = { currency: string; fxDate: string; roePct: string };

/** No currency picked, and none kept. */
const NO_CURRENCY = { currency: "", currencyKeptAtIssue: false };

// Every query also matches the shipment, so a line id from one shipment can't touch another's.
const lineOf = (id: string, companyId: string, shipmentId: string) =>
  and(
    eq(customsInvoiceLineTable.id, id),
    eq(customsInvoiceLineTable.companyId, companyId),
    eq(customsInvoiceLineTable.shipmentId, shipmentId),
    isNull(customsInvoiceLineTable.deletedAt),
  );

class CustomsInvoiceLineRepository extends TenantRepository<typeof customsInvoiceLineTable> {
  constructor() {
    super(db, customsInvoiceLineTable, "customs_invoice_line");
  }

  async listLines(shipmentId: string, companyId: string, reader: Reader = db): Promise<CustomsInvoiceLineRecord[]> {
    return reader
      .select()
      .from(customsInvoiceLineTable)
      .where(
        and(
          eq(customsInvoiceLineTable.companyId, companyId),
          eq(customsInvoiceLineTable.shipmentId, shipmentId),
          isNull(customsInvoiceLineTable.deletedAt),
        ),
      )
      .orderBy(asc(customsInvoiceLineTable.sortOrder), asc(customsInvoiceLineTable.createdAt));
  }

  /**
   * A new line, after the last one there is, under the shipment's billing-currency lock (shared): a currency
   * following a new customer waits for it.
   */
  async addLine(companyId: string, values: Omit<InsertForCompany<typeof customsInvoiceLineTable>, "sortOrder">): Promise<CustomsInvoiceLineRecord> {
    return db.transaction(async (tx) => {
      await billingCurrencyLock(tx, companyId, values.shipmentId, "shared");
      const [last] = await tx
        .select({ next: sql<number>`coalesce(max(${customsInvoiceLineTable.sortOrder}), -1)::int + 1` })
        .from(customsInvoiceLineTable)
        .where(
          and(
            eq(customsInvoiceLineTable.companyId, companyId),
            eq(customsInvoiceLineTable.shipmentId, values.shipmentId),
            isNull(customsInvoiceLineTable.deletedAt),
          ),
        );
      const [row] = await tx
        .insert(customsInvoiceLineTable)
        .values({ ...values, companyId, sortOrder: last?.next ?? 0 })
        .returning();
      return row!;
    });
  }

  /** The line changed; `check` sees it as it is now, under its lock, and throws to refuse the change. */
  async updateLine(
    id: string,
    companyId: string,
    shipmentId: string,
    data: Partial<NewCustomsInvoiceLineRecord>,
    check: (now: CustomsInvoiceLineRecord) => void,
  ): Promise<CustomsInvoiceLineRecord | null> {
    return db.transaction(async (tx) => {
      const [now] = await tx.select().from(customsInvoiceLineTable).where(lineOf(id, companyId, shipmentId)).for("update");
      if (!now) return null;
      check(now);
      const [row] = await tx
        .update(customsInvoiceLineTable)
        .set({ ...data, updatedAt: new Date() })
        .where(lineOf(id, companyId, shipmentId))
        .returning();
      return row ?? null;
    });
  }

  async softDeleteLine(id: string, companyId: string, shipmentId: string): Promise<CustomsInvoiceLineRecord | null> {
    const [row] = await this.db
      .update(customsInvoiceLineTable)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(lineOf(id, companyId, shipmentId))
      .returning();
    return row ?? null;
  }

  async softDeleteForShipment(shipmentId: string, companyId: string): Promise<void> {
    await this.db
      .update(customsInvoiceLineTable)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(customsInvoiceLineTable.companyId, companyId),
          eq(customsInvoiceLineTable.shipmentId, shipmentId),
          isNull(customsInvoiceLineTable.deletedAt),
        ),
      );
  }
}

class CustomsInvoiceRepository extends TenantRepository<typeof customsInvoiceTable> {
  constructor() {
    super(db, customsInvoiceTable, "customs_invoice");
  }

  async getInvoice(shipmentId: string, companyId: string): Promise<CustomsInvoiceRecord | null> {
    return this.getByColumnForCompany(customsInvoiceTable.shipmentId, shipmentId, companyId);
  }

  /** The jobs whose number holds every word of `text`, whatever its case, the newest first, at most `limit`. */
  async jobsWithNumber(companyId: string, text: string, limit: number): Promise<string[]> {
    const match = containsAllWords([customsInvoiceTable.issuedInvoiceNumber], text);
    if (!match) return [];
    const rows = await this.db
      .select({ shipmentId: customsInvoiceTable.shipmentId })
      .from(customsInvoiceTable)
      .where(and(eq(customsInvoiceTable.companyId, companyId), isNull(customsInvoiceTable.deletedAt), match))
      .orderBy(desc(customsInvoiceTable.createdAt))
      .limit(limit);
    return rows.map((r) => r.shipmentId);
  }

  /**
   * The shipment's number; `check` sees the one it has now ("" for none), under the row's lock, and throws to refuse
   * the change. `rate` is kept with the number unless a rate is kept already; without a number none is, nor its currency
   * unless somebody picked it.
   */
  async upsertInvoice(
    shipmentId: string,
    companyId: string,
    issuedInvoiceNumber: string,
    check: (now: string) => void,
    rate: CustomsInvoiceRate | null = null,
  ): Promise<CustomsInvoiceRecord> {
    return this.write(shipmentId, companyId, (now) => {
      check(now?.issuedInvoiceNumber ?? "");
      if (!issuedInvoiceNumber) return { issuedInvoiceNumber, fxDate: null, roePct: null, ...(now?.currencyKeptAtIssue ? NO_CURRENCY : {}) };
      if (!rate || now?.fxDate) return { issuedInvoiceNumber };
      return { issuedInvoiceNumber, ...rate, ...(now?.currency ? { currency: now.currency } : { currencyKeptAtIssue: true }) };
    });
  }

  /** The currency of its total; `check` sees the one it has now ("" for none picked), as upsertInvoice's does the number. */
  async setCurrency(shipmentId: string, companyId: string, currency: string, check: (now: string) => void): Promise<CustomsInvoiceRecord> {
    return this.write(shipmentId, companyId, (now) => {
      check(now?.currency ?? "");
      return { currency, currencyKeptAtIssue: false };
    });
  }

  /**
   * The shipment's invoice changed to what `change` answers of the one it has now (null for none), under the row's lock.
   * The row is made first when there is none, so two first saves at once wait for each other too. A deleted one starts anew.
   */
  private async write(
    shipmentId: string,
    companyId: string,
    change: (now: CustomsInvoiceRecord | null) => Partial<Pick<CustomsInvoiceRecord, "issuedInvoiceNumber" | "currency" | "currencyKeptAtIssue" | "fxDate" | "roePct">>,
  ): Promise<CustomsInvoiceRecord> {
    const mine = and(eq(customsInvoiceTable.companyId, companyId), eq(customsInvoiceTable.shipmentId, shipmentId));
    return db.transaction(async (tx) => {
      await tx
        .insert(customsInvoiceTable)
        .values({ companyId, shipmentId })
        .onConflictDoNothing({ target: [customsInvoiceTable.companyId, customsInvoiceTable.shipmentId] });
      const [now] = await tx.select().from(customsInvoiceTable).where(mine).for("update");
      const values = change(now && !now.deletedAt ? now : null);
      const anew = now?.deletedAt ? { issuedInvoiceNumber: "", ...NO_CURRENCY, fxDate: null, roePct: null } : {};
      const [row] = await tx
        .update(customsInvoiceTable)
        .set({ ...anew, ...values, updatedAt: new Date(), deletedAt: null })
        .where(mine)
        .returning();
      return row!;
    });
  }

  /** Other shipments of the company with this number, compared without spaces and in capitals: the first few. */
  async othersWithNumber(shipmentId: string, companyId: string, issuedInvoiceNumber: string): Promise<string[]> {
    const rows = await this.db
      .select({ shipmentId: customsInvoiceTable.shipmentId })
      .from(customsInvoiceTable)
      .where(
        and(
          eq(customsInvoiceTable.companyId, companyId),
          ne(customsInvoiceTable.shipmentId, shipmentId),
          isNull(customsInvoiceTable.deletedAt),
          sql`upper(regexp_replace(${customsInvoiceTable.issuedInvoiceNumber}, '[[:space:]]+', '', 'g')) = ${invoiceNumberKey(issuedInvoiceNumber)}`,
        ),
      )
      .orderBy(asc(customsInvoiceTable.createdAt))
      .limit(5);
    return rows.map((r) => r.shipmentId);
  }

  async softDeleteForShipment(shipmentId: string, companyId: string): Promise<void> {
    await this.db
      .update(customsInvoiceTable)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(customsInvoiceTable.companyId, companyId),
          eq(customsInvoiceTable.shipmentId, shipmentId),
          isNull(customsInvoiceTable.deletedAt),
        ),
      );
  }
}

export const customsInvoiceLineRepository = new CustomsInvoiceLineRepository();
export const customsInvoiceRepository = new CustomsInvoiceRepository();
