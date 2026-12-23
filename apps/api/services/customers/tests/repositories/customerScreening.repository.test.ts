import { beforeEach, describe, expect, it, vi } from "vitest";

// The screening write (Owl Council 2, C9), run against a stand-in for the database that records what each statement sets.
const fake = vi.hoisted(() => {
  const state = { sets: [] as Record<string, unknown>[], inserts: [] as Record<string, unknown>[], returning: [] as unknown[], locked: [] as unknown[], order: [] as string[], executed: [] as unknown[], wheres: [] as unknown[] };
  const tx = {
    select: () => ({ from: () => ({ where: () => ({ for: async (mode: string) => { state.order.push(`lock:${mode}`); return state.locked; } }) }) }),
    update: () => ({ set: (values: Record<string, unknown>) => { state.order.push("update"); state.sets.push(values); return { where: () => ({ returning: async () => state.returning }) }; } }),
    insert: () => ({ values: async (values: Record<string, unknown>) => { state.inserts.push(values); } }),
  };
  const db = {
    select: () => ({ from: () => ({ where: async (where: unknown) => { state.wheres.push(where); return []; } }) }),
    transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
    execute: async (query: unknown) => {
      state.executed.push(query);
      return { rows: [] };
    },
  };
  return { state, db };
});

vi.mock("../../db/db", () => ({ db: fake.db }));

import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { customerScreeningRepository } from "../../repositories/customerScreening.repository";

const WRITE = { result: "clear" as const, lists: "EU, UN, OFAC", note: "", screenedBy: "petra@ourfuture.biz", screenedByUserId: "u1" };

beforeEach(() => {
  fake.state.sets = [];
  fake.state.inserts = [];
  fake.state.returning = [{ id: "c1" }];
  fake.state.locked = [{ id: "c1", screeningResult: "match" }];
  fake.state.order = [];
  fake.state.executed = [];
  fake.state.wheres = [];
});

describe("recording a screening", () => {
  it("judges it on what is stored under the row's lock, then writes the company and its history at the same moment", async () => {
    const judged: string[] = [];
    const row = await customerScreeningRepository.record("co", "c1", WRITE, (current) => {
      judged.push(current);
      fake.state.order.push("judge");
    });
    expect(row).toEqual({ id: "c1" });
    expect(judged).toEqual(["match"]);
    expect(fake.state.order).toEqual(["lock:update", "judge", "update"]);
    const [set] = fake.state.sets;
    expect(set).toMatchObject({ screeningResult: "clear", screeningLists: "EU, UN, OFAC", screeningNote: "", screenedBy: "petra@ourfuture.biz", screenedByUserId: "u1", screenedDic: "" });
    expect(set!.screenedAt).toBeInstanceOf(Date);
    expect(fake.state.inserts).toEqual([{ companyId: "co", customerId: "c1", ...WRITE, createdAt: set!.screenedAt, updatedAt: set!.screenedAt }]);
  });

  it("writes nothing when the judge refuses", async () => {
    await expect(
      customerScreeningRepository.record("co", "c1", WRITE, () => {
        throw new Error("only a manager");
      }),
    ).rejects.toThrow("only a manager");
    expect(fake.state.sets).toEqual([]);
    expect(fake.state.inserts).toEqual([]);
  });

  it("keeps nothing for a company that is not there", async () => {
    fake.state.locked = [];
    expect(await customerScreeningRepository.record("co", "gone", WRITE, () => undefined)).toBeNull();
    expect(fake.state.inserts).toEqual([]);
  });
});

describe("the companies whose last screening is read", () => {
  const where = () => new PgDialect().sqlToQuery(fake.state.wheres.at(-1) as SQL).sql;

  it("leaves deleted ones out unless asked for, and always reads the caller's company only", async () => {
    await customerScreeningRepository.lastOf("co", ["c1"]);
    expect(where()).toContain('"deleted_at" is null');
    await customerScreeningRepository.lastOf("co", ["c1"], true);
    expect(where()).not.toContain("deleted_at");
    expect(where()).toContain('"company_id" = $1');
  });

  it("counts a deleted company that matched by its name too", async () => {
    await customerScreeningRepository.matchedOf("co");
    expect(where()).not.toContain("deleted_at");
    expect(where()).toContain('"company_id" = $1');
  });
});

describe("the sanctions matches cleared in a period", () => {
  it("takes the period's clear screenings first and looks back only from each of them, not over the whole history", async () => {
    expect(await customerScreeningRepository.cleared("co", new Date("2026-12-10T00:00:00Z"), new Date("2026-12-17T00:00:00Z"), 0)).toEqual({ count: 0, clearings: [] });
    const { sql, params } = new PgDialect().sqlToQuery(fake.state.executed[0] as SQL);
    const flat = sql.replace(/\s+/g, " ");
    // The screening before each clear one, by the customer's own index (customer_id, created_at).
    expect(flat).toContain("JOIN LATERAL ( SELECT x.result FROM customer_screening x WHERE x.company_id = s.company_id AND x.customer_id = s.customer_id AND x.deleted_at IS NULL AND (x.created_at, x.id) < (s.created_at, s.id) ORDER BY x.created_at DESC, x.id DESC LIMIT 1 )");
    expect(flat).not.toMatch(/OVER \(PARTITION BY/);
    expect(flat).toMatch(/WHERE s\.company_id = \$1 AND s\.deleted_at IS NULL AND s\.result = 'clear' AND s\.created_at >= \$2::timestamptz AND s\.created_at < \$3::timestamptz/);
    expect(params.slice(0, 3)).toEqual(["co", "2026-12-10T00:00:00.000Z", "2026-12-17T00:00:00.000Z"]);
  });
});
