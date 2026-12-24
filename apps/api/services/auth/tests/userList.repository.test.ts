import { describe, expect, it, vi } from "vitest";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

// The users list's query, built against a stand-in for the database that records its ORDER BY.
const asked = vi.hoisted(() => ({ orderBy: [] as unknown[] }));
vi.mock("../db/db", () => {
  const chain: Record<string, unknown> = {};
  for (const step of ["select", "from", "where"]) chain[step] = () => chain;
  chain.orderBy = (...order: unknown[]) => {
    asked.orderBy = order;
    return chain;
  };
  chain.limit = async () => [];
  return { db: chain };
});

import { userRepository } from "../repositories/user.repository";

describe("the company's users", () => {
  it("come in a fixed order: by name, or by e-mail without one, then by e-mail (OR30-0760)", async () => {
    await userRepository.listByCompany("86f202b1-7449-441b-9c5b-5bf4d89f8d88");
    const [name, email, id] = asked.orderBy;
    const sql = (part: unknown) => new PgDialect().sqlToQuery(part as SQL).sql;
    expect(sql(name)).toBe(`lower(coalesce(nullif("app_user"."display_name", ''), "app_user"."email"))`);
    expect(sql(email)).toBe(`lower("app_user"."email")`);
    expect(id).toBeDefined();
  });
});
