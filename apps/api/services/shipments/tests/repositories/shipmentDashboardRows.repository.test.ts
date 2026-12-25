import { expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/pg-proxy";

const asked = vi.hoisted(() => ({ sql: "", params: [] as unknown[] }));
vi.mock("../../db/db", () => ({
  db: drizzle(async (sql, params) => {
    Object.assign(asked, { sql, params });
    return { rows: [] };
  }),
}));

import { shipmentRepository } from "../../repositories/shipment.repository";

it("the summary reads every live shipment of the company, each with its own pick-up on the timeline", async () => {
  await shipmentRepository.dashboardRows("c1", ["Cancelled"]);
  expect(asked.sql).not.toContain(" limit ");
  expect(asked.sql).toContain('"company_id" = $1');
  expect(asked.sql).toContain('"deleted_at" is null');
  // Not a bare "id", which would be the timeline event's own.
  expect(asked.sql).toContain('FROM "shipment_tracking_event" picked WHERE picked.shipment_id = "shipment"."id"');
  expect(asked.params).toEqual(["c1", "Cancelled"]);
});
