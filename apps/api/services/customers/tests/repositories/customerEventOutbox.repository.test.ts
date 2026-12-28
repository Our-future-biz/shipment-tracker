import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName, type SQL, type Table } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

// Every change of a name other services copy writes the event it owes in its own transaction, so an event
// that can't be published is never lost (before, the edit was saved, the user was told "Failed to save" and
// the quotes kept the old name). Run against a stand-in for the database that records the writes.
const fake = vi.hoisted(() => {
  const state = { inTx: false, owed: [] as { inTx: boolean; topic: unknown; subjectId: unknown; customerId: unknown; event: unknown }[], cancels: [] as unknown[], returning: {} as Record<string, unknown[]>, found: [] as unknown[], executed: [] as unknown[] };
  return { state, tableName: (_table: unknown): string => "" };
});
vi.mock("../../db/db", () => {
  const tx = {
    select: () => ({ from: () => ({ where: () => ({ for: async () => fake.state.found, limit: () => Object.assign(Promise.resolve(fake.state.found), { for: async () => fake.state.found }) }) }) }),
    update: (table: unknown) => ({
      set: (set: Record<string, unknown>) => ({
        where: (where: unknown) => {
          // The older events a change cancels, by the condition they are found with.
          if (fake.tableName(table) === "customer_event_outbox") fake.state.cancels.push(where);
          return Object.assign(Promise.resolve(undefined), { returning: async () => (fake.state.returning[fake.tableName(table)] ?? []).map((row) => ({ ...(row as object), ...set })) });
        },
      }),
    }),
    insert: (table: unknown) => ({
      values: async (values: Record<string, unknown> | Record<string, unknown>[]) => {
        if (fake.tableName(table) !== "customer_event_outbox") return;
        for (const { topic, subjectId, customerId, event } of [values].flat()) fake.state.owed.push({ inTx: fake.state.inTx, topic, subjectId, customerId, event });
      },
    }),
  };
  return {
    db: {
      // The outbox's own statements (OutboxRepository), recorded as written.
      execute: async (query: unknown) => {
        fake.state.executed.push(query);
        return { rows: [], rowCount: 1 };
      },
      transaction: async (work: (t: typeof tx) => Promise<unknown>) => {
        fake.state.inTx = true;
        try {
          return await work(tx);
        } finally {
          fake.state.inTx = false;
        }
      },
    },
  };
});
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));

import { contactRepository } from "../../repositories/contact.repository";
import { customerRepository } from "../../repositories/customer.repository";
import { customerEventOutboxRepository } from "../../repositories/customerEventOutbox.repository";
import { SUPERSEDED_NOTE } from "../../../../lib/outbox/outboxRepository";

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const ALFA = { id: "c1", companyId: COMPANY, companyName: "Alfa s.r.o.", label: "KEY ACCOUNT" };
const PETR = { id: "k1", companyId: COMPANY, customerId: "c1", name: "Petr Masák", email: "petr@alfa.cz", phone: "+420 777 111 222" };
const customerEvent = (over: object = {}) => ({
  inTx: true, topic: "customer-changed", customerId: "c1", subjectId: "c1", event: { companyId: COMPANY, customerId: "c1", companyName: "Alfa s.r.o.", label: "KEY ACCOUNT", deleted: false, ...over },
});
const contactEvent = (over: object = {}) => ({
  inTx: true, topic: "contact-changed", customerId: "c1", subjectId: "k1",
  event: { companyId: COMPANY, customerId: "c1", contactId: "k1", name: "Petr Masák", email: "petr@alfa.cz", phone: "+420 777 111 222", deleted: false, ...over },
});

beforeEach(() => {
  fake.tableName = (table) => getTableName(table as Table);
  Object.assign(fake.state, { inTx: false, owed: [], cancels: [], returning: { customer: [ALFA], contact: [PETR] }, found: [{ ...ALFA, deletedAt: new Date() }], executed: [] });
});

describe("the event a change of a customer owes", () => {
  it("is written with an edit, with the name and account type as saved", async () => {
    await customerRepository.updateForCompany("c1", COMPANY, { companyName: "Alfa Group s.r.o." });
    await customerRepository.updateLocked("c1", COMPANY, async () => ({ label: "STANDARD" }), { announce: true });
    expect(fake.state.owed).toEqual([customerEvent({ companyName: "Alfa Group s.r.o." }), customerEvent({ label: "STANDARD" })]);
  });

  it("is not written by a save of the supplier terms, nor for a customer that isn't there", async () => {
    await customerRepository.updateLocked("c1", COMPANY, async () => ({ supplierPaymentDays: 30 }));
    fake.state.found = [];
    await expect(customerRepository.updateForCompany("x", COMPANY, { companyName: "Beta" })).resolves.toBeNull();
    expect(fake.state.owed).toEqual([]);
  });

  it("is written with a delete (deleted: true), and one of each contact hidden with it", async () => {
    await customerRepository.softDeleteWithChildren("c1", COMPANY);
    expect(fake.state.owed).toEqual([customerEvent({ deleted: true }), contactEvent({ deleted: true })]);
  });

  it("is written with a restore (deleted: false), and its contacts' again so the copies link them again", async () => {
    await customerRepository.restoreWithChildren("c1", COMPANY);
    expect(fake.state.owed).toEqual([customerEvent(), contactEvent()]);
  });
});

describe("the event a change of a contact owes", () => {
  it("is written with an edit, with the name, e-mail and phone as saved", async () => {
    await contactRepository.updateInCustomer("k1", COMPANY, "c1", { email: "masak@alfa.cz" });
    expect(fake.state.owed).toEqual([contactEvent({ email: "masak@alfa.cz" })]);
  });

  it("is written with a delete, with the last details it had", async () => {
    await contactRepository.softDeleteForCompany("k1", COMPANY);
    expect(fake.state.owed).toEqual([contactEvent({ deleted: true })]);
  });
});

// Review of system-30: the update that cancels them named no company (CLAUDE.md: every query on a tenant table does).
describe("the older events a change cancels", () => {
  it("are looked for among the company's own", async () => {
    await customerRepository.updateForCompany("c1", COMPANY, { companyName: "Alfa Group s.r.o." });
    await contactRepository.updateInCustomer("k1", COMPANY, "c1", { email: "masak@alfa.cz" });
    const dialect = new PgDialect();
    const cancels = fake.state.cancels.map((where) => dialect.sqlToQuery(where as SQL));
    expect(cancels).toHaveLength(2);
    for (const { sql, params } of cancels) {
      expect(sql).toMatch(/"company_id" = \$1/);
      expect(params[0]).toBe(COMPANY);
    }
  });
});

// Re-review of system-30: a failure stayed failed (shown, warned about every minute) after a newer change of the same
// record was published, though the subscribers read the record as it is now and the copies were current.
describe("the older failures a change sent makes obsolete", () => {
  it("are the company's failed events of the same record and topic, older than the one sent", async () => {
    await expect(customerEventOutboxRepository.supersedeFailedBy(COMPANY, "o9")).resolves.toBe(1);
    expect(fake.state.executed).toHaveLength(1);
    const { sql, params } = new PgDialect().sqlToQuery(fake.state.executed[0] as SQL);
    expect(sql).toMatch(/SET status = 'cancelled'/);
    expect(sql).toMatch(/WHERE x\.company_id = \$\d+/);
    expect(sql).toContain(`y.id = $`);
    expect(sql).toContain(`y."subject_id" = x."subject_id"`);
    expect(sql).toContain(`x."topic" IN (`);
    expect(sql).toContain(`y.company_id = x.company_id AND y."subject_id" = x."subject_id" AND y."topic" = x."topic" AND y.status = 'sent'`);
    expect(sql).toContain("(y.created_at, y.id) > (x.created_at, x.id)");
    expect(sql).toContain("x.status = 'failed'");
    expect(params).toEqual(expect.arrayContaining([SUPERSEDED_NOTE, COMPANY, "o9", "customer-changed", "contact-changed"]));
  });

  it("are cancelled by \"Send again\" too, instead of being published again", async () => {
    await customerEventOutboxRepository.requeueFailed(COMPANY, ["o1"], null);
    const [cancel] = fake.state.executed.map((q) => new PgDialect().sqlToQuery(q as SQL));
    expect(cancel!.sql).toContain(`x."topic" IN (`);
    expect(cancel!.params).toEqual(expect.arrayContaining([SUPERSEDED_NOTE, COMPANY, "o1"]));
  });
});
