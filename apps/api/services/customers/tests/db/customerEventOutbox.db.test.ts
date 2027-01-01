import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

// The change events the Customer Database owes, against its database (migration 0001). Runs only under
// `encore test` with CUSTOMERS_DB_TESTS=1 (the Encore runtime opens the database):
//   CUSTOMERS_DB_TESTS=1 encore test services/customers/tests/db/customerEventOutbox.db.test.ts
describe.skipIf(!process.env.CUSTOMERS_DB_TESTS)("a customer's change events", () => {
  it("go out newest first and at once: an older one still waiting for its next try is obsolete", async () => {
    const { db } = await import("../../db/db");
    const { customerRepository } = await import("../../repositories/customer.repository");
    const { customerEventOutboxRepository } = await import("../../repositories/customerEventOutbox.repository");
    const { customerEventOutboxTable: outbox } = await import("../../schemas/customerEventOutbox.schema");
    const { customerTable } = await import("../../schemas/customer.schema");
    const { asc, eq } = await import("drizzle-orm");
    const company = randomUUID();
    const [customer] = await db.insert(customerTable).values({ companyId: company, ico: "", companyName: "Alfa" }).returning();
    const [other] = await db.insert(customerTable).values({ companyId: company, ico: "", companyName: "Beta" }).returning();
    const owed = () => db.select().from(outbox).where(eq(outbox.companyId, company)).orderBy(asc(outbox.createdAt));
    try {
      await customerRepository.updateForCompany(other!.id, company, { companyName: "Beta 2" });
      await customerRepository.updateForCompany(customer!.id, company, { companyName: "Alfa 2" });
      // Messaging is down: the first try failed, the next is in an hour.
      const [first] = await customerEventOutboxRepository.claimDue(10, customer!.id);
      await customerEventOutboxRepository.markRetry(first!.id, first!.attempts, "down", new Date(Date.now() + 3_600_000));
      await customerRepository.updateForCompany(customer!.id, company, { companyName: "Alfa 3" });
      expect((await owed()).map((r) => [(r.event as { companyName: string }).companyName, r.status])).toEqual([["Beta 2", "pending"], ["Alfa 2", "cancelled"], ["Alfa 3", "pending"]]);
      const due = await customerEventOutboxRepository.claimDue(10, customer!.id);
      expect(due.map((r) => (r.event as { companyName: string }).companyName)).toEqual(["Alfa 3"]);
      // Another edit while that one is being published: it did go out, so it is recorded as sent.
      await customerRepository.updateForCompany(customer!.id, company, { companyName: "Alfa 4" });
      expect(await customerEventOutboxRepository.markSent(due[0]!.id, due[0]!.attempts)).toBe("cancelled");
      expect((await owed()).map((r) => r.status)).toEqual(["pending", "cancelled", "sent", "pending"]);
      // A logo is not announced: the services copy the name.
      await customerRepository.updateLocked(customer!.id, company, async () => ({ logoData: "x" }));
      expect(await owed()).toHaveLength(4);
    } finally {
      await db.delete(outbox).where(eq(outbox.companyId, company));
      await db.delete(customerTable).where(eq(customerTable.companyId, company));
    }
  });

  it("are owed by a screening that matched, not by a clear one (Council Outlay 19, C6)", async () => {
    const { db } = await import("../../db/db");
    const { customerScreeningRepository } = await import("../../repositories/customerScreening.repository");
    const { customerEventOutboxTable: outbox } = await import("../../schemas/customerEventOutbox.schema");
    const { customerTable } = await import("../../schemas/customer.schema");
    const { customerScreeningTable } = await import("../../schemas/customerScreening.schema");
    const { eq } = await import("drizzle-orm");
    const company = randomUUID();
    const [customer] = await db.insert(customerTable).values({ companyId: company, ico: "", companyName: "Alfa" }).returning();
    const owed = () => db.select().from(outbox).where(eq(outbox.companyId, company));
    const write = (result: "clear" | "match") => ({ result, lists: "EU", note: "x", screenedBy: "jana@x.cz", screenedByUserId: null });
    try {
      await customerScreeningRepository.record(company, customer!.id, write("clear"), () => undefined);
      expect(await owed()).toEqual([]);
      await customerScreeningRepository.record(company, customer!.id, write("match"), () => undefined);
      expect(await owed()).toMatchObject([{ customerId: customer!.id, status: "pending" }]);
    } finally {
      await db.delete(outbox).where(eq(outbox.companyId, company));
      await db.delete(customerScreeningTable).where(eq(customerScreeningTable.companyId, company));
      await db.delete(customerTable).where(eq(customerTable.companyId, company));
    }
  });

  // "Send again" on a company's page (review of system-30): only its own failed events, of its own company.
  it("that failed for good are found per customer and company, and sent again with a fresh count", async () => {
    const { db } = await import("../../db/db");
    const { customerRepository } = await import("../../repositories/customer.repository");
    const { customerEventOutboxRepository } = await import("../../repositories/customerEventOutbox.repository");
    const { customerEventOutboxTable: outbox } = await import("../../schemas/customerEventOutbox.schema");
    const { customerTable } = await import("../../schemas/customer.schema");
    const { eq, inArray } = await import("drizzle-orm");
    const [company, stranger] = [randomUUID(), randomUUID()];
    const [alfa] = await db.insert(customerTable).values({ companyId: company, ico: "", companyName: "Alfa" }).returning();
    const [beta] = await db.insert(customerTable).values({ companyId: company, ico: "", companyName: "Beta" }).returning();
    try {
      await customerRepository.updateForCompany(alfa!.id, company, { companyName: "Alfa 2" });
      await customerRepository.updateForCompany(beta!.id, company, { companyName: "Beta 2" });
      for (const customerId of [alfa!.id, beta!.id]) {
        for (const row of await customerEventOutboxRepository.claimDue(10, customerId)) await customerEventOutboxRepository.markFailed(row.id, row.attempts, "down");
      }
      const failed = await customerEventOutboxRepository.failedOfCustomer(company, alfa!.id);
      expect(failed.map((r) => (r.event as { companyName: string }).companyName)).toEqual(["Alfa 2"]);
      expect(await customerEventOutboxRepository.failedOfCustomer(stranger, alfa!.id)).toEqual([]);
      // Another company's "Send again" with these ids changes nothing.
      expect(await customerEventOutboxRepository.requeueFailed(stranger, failed.map((r) => r.id), null)).toEqual([]);
      const requeued = await customerEventOutboxRepository.requeueFailed(company, failed.map((r) => r.id), null);
      expect(requeued.map((r) => [r.status, r.attempts, r.lastError])).toEqual([["pending", 0, ""]]);
      const rows = await db.select().from(outbox).where(inArray(outbox.customerId, [alfa!.id, beta!.id]));
      expect(rows.map((r) => [r.customerId === alfa!.id ? "Alfa" : "Beta", r.status]).sort()).toEqual([["Alfa", "pending"], ["Beta", "failed"]]);
    } finally {
      await db.delete(outbox).where(eq(outbox.companyId, company));
      await db.delete(customerTable).where(eq(customerTable.companyId, company));
    }
  });

  // Re-review of system-30: an older failure stayed failed, shown and warned about every minute, after a newer
  // change of the same record was published (the subscribers read the record as it is now).
  it("that failed for good are owed no more once a newer change of the same record was sent", async () => {
    const { db } = await import("../../db/db");
    const { customerRepository } = await import("../../repositories/customer.repository");
    const { customerEventOutboxRepository: repo } = await import("../../repositories/customerEventOutbox.repository");
    const { customerEventOutboxTable: outbox } = await import("../../schemas/customerEventOutbox.schema");
    const { customerTable } = await import("../../schemas/customer.schema");
    const { SUPERSEDED_NOTE } = await import("../../../../lib/outbox/outboxRepository");
    const { asc, eq } = await import("drizzle-orm");
    const [company, stranger] = [randomUUID(), randomUUID()];
    const [alfa] = await db.insert(customerTable).values({ companyId: company, ico: "", companyName: "Alfa" }).returning();
    const [beta] = await db.insert(customerTable).values({ companyId: company, ico: "", companyName: "Beta" }).returning();
    const failOne = async (customerId: string) => {
      const [row] = await repo.claimDue(10, customerId);
      await repo.markFailed(row!.id, row!.attempts, "down");
    };
    try {
      await customerRepository.updateForCompany(alfa!.id, company, { companyName: "Alfa 2" });
      await failOne(alfa!.id);
      await customerRepository.updateForCompany(beta!.id, company, { companyName: "Beta 2" });
      await failOne(beta!.id);
      expect((await repo.unsentHealth(10, company)).failed).toBe(2);
      await customerRepository.updateForCompany(alfa!.id, company, { companyName: "Alfa 3" });
      const [newer] = await repo.claimDue(10, alfa!.id);
      expect(await repo.markSent(newer!.id, newer!.attempts)).toBe("pending");
      // Another company's call names none of these rows.
      expect(await repo.supersedeFailedBy(stranger, newer!.id)).toBe(0);
      expect(await repo.supersedeFailedBy(company, newer!.id)).toBe(1);
      const rows = await db.select().from(outbox).where(eq(outbox.companyId, company)).orderBy(asc(outbox.createdAt));
      expect(rows.map((r) => [(r.event as { companyName: string }).companyName, r.status, r.status === "cancelled" ? r.lastError : ""])).toEqual([
        ["Alfa 2", "cancelled", SUPERSEDED_NOTE],
        ["Beta 2", "failed", ""],
        ["Alfa 3", "sent", ""],
      ]);
      expect((await repo.unsentHealth(10, company)).failed).toBe(1);
      expect(await repo.failedOfCustomer(company, alfa!.id)).toEqual([]);
      expect((await repo.failedOfCustomer(company, beta!.id)).map((r) => (r.event as { companyName: string }).companyName)).toEqual(["Beta 2"]);
    } finally {
      await db.delete(outbox).where(eq(outbox.companyId, company));
      await db.delete(customerTable).where(eq(customerTable.companyId, company));
    }
  });
});
