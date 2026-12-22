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
});
