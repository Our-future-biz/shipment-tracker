import { expect, it, vi } from "vitest";

// shipmentRepository.customerJobs as the statement Postgres gets (a real drizzle over a stand-in client).
const fake = vi.hoisted(() => ({ queries: [] as { text: string; values: unknown[] }[] }));
vi.mock("../../db/db", async () => {
  const { drizzle } = await import("drizzle-orm/node-postgres");
  const client = {
    query: async (config: { text: string; values?: unknown[] }, values?: unknown[]) => {
      fake.queries.push({ text: config.text, values: values ?? config.values ?? [] });
      return { rows: [], rowCount: 0, fields: [] };
    },
  };
  return { db: drizzle(client as never) };
});

import { shipmentRepository } from "../../repositories/shipment.repository";

it("the jobs behind the Customer Database list's money: one statement, the company's live ones with a customer, not cancelled", async () => {
  await shipmentRepository.customerJobs("86f202b1-7449-441b-9c5b-5bf4d89f8d88");
  expect(fake.queries).toHaveLength(1);
  const { text, values } = fake.queries[0]!;
  expect(text).toContain(
    'where ("shipment"."company_id" = $1 and "shipment"."customer_id" is not null and "shipment"."deleted_at" is null and "shipment"."status" IS DISTINCT FROM $2)',
  );
  // A Domestic or Road Department job's rates go by its delivery (fault 252).
  for (const column of ["department", "planned_delivery_date", "actual_delivery_date"]) expect(text.split(" from ")[0]).toContain(`"${column}"`);
  expect(values).toEqual(["86f202b1-7449-441b-9c5b-5bf4d89f8d88", "Cancelled Shipment"]);
});

it("the jobs a page of the Shipments list is valued by: only the company's live ones of the ids given", async () => {
  fake.queries.length = 0;
  await shipmentRepository.jobDates("86f202b1-7449-441b-9c5b-5bf4d89f8d88", ["11111111-1111-4111-8111-111111111111"]);
  await shipmentRepository.jobDates("86f202b1-7449-441b-9c5b-5bf4d89f8d88", []);
  expect(fake.queries).toHaveLength(1);
  const { text, values } = fake.queries[0]!;
  expect(text).toContain('where ("shipment"."company_id" = $1 and "shipment"."id" in ($2) and "shipment"."deleted_at" is null)');
  for (const column of ["sales_person", "actual_arrival", "actual_departure", "actual_delivery_date"]) expect(text.split(" from ")[0]).toContain(`"${column}"`);
  expect(values).toEqual(["86f202b1-7449-441b-9c5b-5bf4d89f8d88", "11111111-1111-4111-8111-111111111111"]);
});
