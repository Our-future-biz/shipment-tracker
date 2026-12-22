import { beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/pg-proxy";
import type { FailureRule } from "../../../lib/loginRules";

// The queries of one counted login, written down by a stand-in for the database. The
// haulier portal counts and prunes the same way (trucking/tests/portalThrottle.repository.test.ts).
const asked = vi.hoisted(() => ({ queries: [] as { sql: string; params: unknown[] }[], db: {} as Record<string, unknown> }));
vi.mock("../db/db", () => ({ db: asked.db }));

import { loginThrottleRepository } from "../repositories/loginThrottle.repository";

const NOW = new Date("2026-12-28T07:00:00Z");
const RULE: FailureRule = { max: 5, windowMs: 900_000, baseLockMs: 900_000, maxLockMs: 3_600_000 };

beforeEach(() => {
  asked.queries = [];
  const recorder = drizzle(async (sql, params) => {
    asked.queries.push({ sql, params });
    // key, failures, window_started_at, locked_until, lock_level, updated_at
    return { rows: sql.startsWith("insert") || sql.startsWith("update") ? [["acct:a@b.cz", 1, NOW.toISOString(), null, 0, NOW.toISOString()]] : [] };
  });
  Object.assign(asked.db, { transaction: (work: (tx: unknown) => Promise<unknown>) => work(recorder) });
});

const count = () => loginThrottleRepository.fail("acct:a@b.cz", NOW, RULE);

describe("the app login: a counted attempt", () => {
  it("takes its row's lock with the statement that makes the row", async () => {
    await count();
    expect(asked.queries[0]!.sql).toMatch(/^insert into .* on conflict \("key"\) do update set "key" = excluded\.key returning/);
  });

  // The account's row and the IP's row are counted at the same time: after two quiet days each pruned
  // the other one's locked row, both waited, and Postgres stopped one ("an internal error occurred").
  it("prunes old rows without waiting for a row another login holds", async () => {
    await count();
    const prune = asked.queries.at(-1)!.sql;
    expect(prune).toMatch(/^delete from /);
    expect(prune).toContain("for update skip locked");
  });
});
