import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

// What the database itself holds of a handling agent's account. Run with the Encore runtime:
//   AUTH_DB_TESTS=1 encore test services/auth/tests/db
describe.skipIf(!process.env.AUTH_DB_TESTS)("a handling agent's account in the database", () => {
  it("always has its company, and nobody else has one", async () => {
    const { db } = await import("../../db/db");
    const { companyTable } = await import("../../schemas/company.schema");
    const { userTable } = await import("../../schemas/user.schema");
    const slug = `agent-${randomUUID()}`;
    const [company] = await db.insert(companyTable).values({ name: slug, slug }).returning();
    const add = (role: string, agentCustomerId: string | null) =>
      db.insert(userTable).values({ companyId: company!.id, email: `${randomUUID()}@test.local`, passwordHash: "x", role, agentCustomerId }).returning();
    const customerId = randomUUID();
    expect((await add("agent", customerId))[0]).toMatchObject({ role: "agent", agentCustomerId: customerId });
    expect((await add("user", null))[0]).toMatchObject({ role: "user", agentCustomerId: null });
    await expect(add("agent", null)).rejects.toThrow();
    await expect(add("user", customerId)).rejects.toThrow();
    await expect(add("nobody", null)).rejects.toThrow();
  });

  it("is counted for its company while it can sign in, before that company is deleted in the Customer Database", async () => {
    const { db } = await import("../../db/db");
    const { companyTable } = await import("../../schemas/company.schema");
    const { userTable } = await import("../../schemas/user.schema");
    const { userRepository } = await import("../../repositories/user.repository");
    const slug = `agent-${randomUUID()}`;
    const [company] = await db.insert(companyTable).values({ name: slug, slug }).returning();
    const customerId = randomUUID();
    const add = (agentCustomerId: string, more = {}) => db.insert(userTable).values({ companyId: company!.id, email: `${randomUUID()}@test.local`, passwordHash: "x", role: "agent", agentCustomerId, ...more });
    await add(customerId);
    await add(customerId, { deletedAt: new Date() });
    await add(randomUUID());
    expect(await userRepository.countAgentAccounts(customerId, company!.id)).toBe(1);
    expect(await userRepository.countAgentAccounts(customerId, randomUUID())).toBe(0);
    // An e-mail goes to it, and not to one that has no password yet.
    await add(customerId, { passwordHash: "" });
    expect(await userRepository.agentAddresses(customerId, company!.id)).toHaveLength(1);
    expect(await userRepository.agentAddresses(customerId, randomUUID())).toEqual([]);
  });
});
