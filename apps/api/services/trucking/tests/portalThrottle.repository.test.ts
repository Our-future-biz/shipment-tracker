import { beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/pg-proxy";
import type { FailureRule } from "../../../lib/loginRules";

// The queries of one counted login, written down by a stand-in for the database. The
// app's login counts and prunes the same way (auth/tests/loginThrottle.repository.test.ts).
const asked = vi.hoisted(() => ({ queries: [] as { sql: string; params: unknown[] }[], db: {} as Record<string, unknown> }));
vi.mock("../db/db", () => ({ db: asked.db }));
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import { portalRepository } from "../repositories/portal.repository";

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

const count = () => portalRepository.failThrottle("ip:1.2.3.4", NOW, RULE);

describe("the haulier portal: a counted attempt", () => {
  it("takes its row's lock with the statement that makes the row", async () => {
    await count();
    expect(asked.queries[0]!.sql).toMatch(/^insert into .* on conflict \("key"\) do update set "key" = excluded\.key returning/);
  });

  // Two addresses failing at the same time after two quiet days: each pruned
  // the other one's locked row, both waited, and Postgres stopped one ("an internal error occurred").
  it("prunes old rows without waiting for a row another login holds", async () => {
    await count();
    const prune = asked.queries.at(-1)!.sql;
    expect(prune).toMatch(/^delete from /);
    expect(prune).toContain("for update skip locked");
  });
});
