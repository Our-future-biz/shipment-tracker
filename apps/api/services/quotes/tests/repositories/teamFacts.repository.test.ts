import { beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/pg-proxy";

// The team line of Sales → Managers, read through drizzle against a stand-in for the driver that records
// the statements. What they count of real rows needs a database and is not checked here.
const fake = vi.hoisted(() => ({ statements: [] as { sql: string; params: unknown[] }[] }));
vi.mock("../../db/db", () => ({
  db: drizzle(async (sql, params) => {
    fake.statements.push({ sql, params });
    return { rows: sql.includes("percentile_cont") ? [[2, 1, 5, "3.25"]] : [["Price", 1]] };
  }),
}));

import { salesQuoteRepository } from "../../repositories/salesQuote.repository";

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";

beforeEach(() => {
  fake.statements = [];
});

describe("salesQuoteRepository.teamFacts", () => {
  it("counts a quote and its revisions as sent once: a revision is no first sending (SA30-3750)", async () => {
    await expect(salesQuoteRepository.teamFacts(COMPANY, new Date("2026-11-22T00:00:00.000Z"))).resolves.toEqual({
      won: 2,
      lost: 1,
      sent: 5,
      medianHoursToFirstSent: 3.3,
      lostReasons: [{ reason: "Price", count: 1 }],
    });
    const totals = fake.statements.find((s) => s.sql.includes("percentile_cont"))!;
    // Both the number sent and the median leave the revisions out.
    expect(totals.sql.match(/AND NOT "quote"\."quote_number" ~ \$\d+/g)).toHaveLength(2);
    expect(totals.params.filter((p) => p === "-R[0-9]+$")).toHaveLength(2);
    expect(totals.params).toContain(COMPANY);
  });
});
