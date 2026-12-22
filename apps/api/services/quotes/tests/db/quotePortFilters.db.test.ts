import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

// The Quotes list's Port of Loading / Port of Discharge filters find what those columns show: the
// port, else the quote's Origin or Destination. Runs only under `encore test` with QUOTES_DB_TESTS=1:
//   QUOTES_DB_TESTS=1 encore test services/quotes/tests/db/quotePortFilters.db.test.ts
describe.skipIf(!process.env.QUOTES_DB_TESTS)("the quote list's port filters", () => {
  it("read the port shown, and the place only where there is no port", async () => {
    const { db } = await import("../../db/db");
    const { salesQuoteRepository } = await import("../../repositories/salesQuote.repository");
    const { quoteTable } = await import("../../schemas/quote.schema");
    const { columnFiltersOf } = await import("../../utils/quoteColumnFilters.utils");
    const { eq } = await import("drizzle-orm");
    const company = randomUUID();
    const quote = (quoteNumber: string, data: Record<string, string>) => ({ companyId: company, quoteNumber, status: "draft" as const, data });
    await db.insert(quoteTable).values([
      quote("QCZFCL20261222001", { pol: "Hamburg (DEHAM)", origin: "Plzeň", pod: "Shanghai (CNSHA)", destination: "Suzhou" }),
      quote("QCZROA20261222002", { pol: "", origin: "Plzeň", destination: "Brno" }),
    ]);
    const find = async (key: string, value: string) => {
      const filter = { columns: columnFiltersOf(JSON.stringify([{ key, value }])) };
      const page = { limit: 10, offset: 0, sortBy: "createdAt", sortDirection: "desc" as const };
      const { rows } = await salesQuoteRepository.list(company, filter, page, { today: "2026-12-22", dueBefore: new Date("2026-12-22T00:00:00Z") });
      return rows.map((r) => r.quoteNumber);
    };
    try {
      expect(await find("origin", "hamburg")).toEqual(["QCZFCL20261222001"]);
      expect(await find("origin", "plzen")).toEqual(["QCZROA20261222002"]);
      expect(await find("destination", "shanghai")).toEqual(["QCZFCL20261222001"]);
      expect(await find("destination", "suzhou")).toEqual([]);
      expect(await find("destination", "brno")).toEqual(["QCZROA20261222002"]);
    } finally {
      await db.delete(quoteTable).where(eq(quoteTable.companyId, company));
    }
  });
});
