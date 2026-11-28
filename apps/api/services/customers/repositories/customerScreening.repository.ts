import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { TenantRepository } from "../../../lib/db/repository";
import type { ScreeningResult } from "../../../lib/screening";
import { db } from "../db/db";
import { customerTable, type CustomerRecord } from "../schemas/customer.schema";
import { customerScreeningTable, type CustomerScreeningRecord } from "../schemas/customerScreening.schema";

/** A screening as it is recorded: what it found, against which lists, the note, and who. */
export interface ScreeningWrite {
  result: ScreeningResult;
  lists: string;
  note: string;
  screenedBy: string;
  screenedByUserId: string | null;
}

class CustomerScreeningRepository extends TenantRepository<typeof customerScreeningTable> {
  constructor() {
    super(db, customerScreeningTable, "customer_screening");
  }

  /**
   * Records a screening of the live company: on the customer as its last one, and in its history, in
   * one transaction. The row is locked first and `judge` asked on what is stored then (a throw
   * refuses), so a manager's clearing and somebody's match recorded at once are judged in turn, and
   * the screening on the company is always the newest of its history. Null when there is no such
   * live company.
   */
  async record(companyId: string, customerId: string, write: ScreeningWrite, judge: (current: string) => void): Promise<CustomerRecord | null> {
    return this.db.transaction(async (tx) => {
      const live = and(eq(customerTable.id, customerId), eq(customerTable.companyId, companyId), isNull(customerTable.deletedAt));
      const [locked] = await tx.select({ id: customerTable.id, screeningResult: customerTable.screeningResult }).from(customerTable).where(live).for("update");
      if (!locked) return null;
      judge(locked.screeningResult);
      const now = new Date();
      const [row] = await tx
        .update(customerTable)
        .set({
          screeningResult: write.result,
          screeningLists: write.lists,
          screeningNote: write.note,
          screenedBy: write.screenedBy,
          screenedByUserId: write.screenedByUserId,
          screenedAt: now,
          updatedAt: now,
        })
        .where(live)
        .returning();
      if (!row) return null;
      await tx.insert(customerScreeningTable).values({ companyId, customerId, ...write, createdAt: now, updatedAt: now });
      return row;
    });
  }

  /** Every screening of the company, newest first. */
  async listForCustomer(companyId: string, customerId: string): Promise<CustomerScreeningRecord[]> {
    return this.db
      .select()
      .from(customerScreeningTable)
      .where(and(eq(customerScreeningTable.companyId, companyId), eq(customerScreeningTable.customerId, customerId), isNull(customerScreeningTable.deletedAt)))
      .orderBy(desc(customerScreeningTable.createdAt), desc(customerScreeningTable.id));
  }

  /** The last screening of the company's live customers among `ids`: one read whatever their number. */
  async lastOf(companyId: string, ids: string[]): Promise<{ id: string; companyName: string; screeningResult: string; screenedAt: Date | null }[]> {
    if (!ids.length) return [];
    return this.db
      .select({ id: customerTable.id, companyName: customerTable.companyName, screeningResult: customerTable.screeningResult, screenedAt: customerTable.screenedAt })
      .from(customerTable)
      .where(and(eq(customerTable.companyId, companyId), inArray(customerTable.id, ids), isNull(customerTable.deletedAt)));
  }

  /** The company's live customers whose last screening found a match or a possible match (Review money M2): few, read in one go. */
  async matchedOf(companyId: string): Promise<{ id: string; companyName: string; screeningResult: string; screenedAt: Date | null }[]> {
    const hits: ScreeningResult[] = ["match", "possible_match"];
    return this.db
      .select({ id: customerTable.id, companyName: customerTable.companyName, screeningResult: customerTable.screeningResult, screenedAt: customerTable.screenedAt })
      .from(customerTable)
      .where(and(eq(customerTable.companyId, companyId), inArray(customerTable.screeningResult, hits), isNull(customerTable.deletedAt)));
  }
}

export const customerScreeningRepository = new CustomerScreeningRepository();
