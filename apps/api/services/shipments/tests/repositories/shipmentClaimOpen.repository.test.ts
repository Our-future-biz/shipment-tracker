import { beforeEach, describe, expect, it, vi } from "vitest";
import { type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

// Which shipments have a claim still open, for Warehouse Concept's retention (Review 5, M3): the warehouse erases a
// driver's evidence of every shipment this does not return, so the statuses, the company and the deleted filter are
// what keeps it. Run against a stand-in for the database that records the statement.
const fake = vi.hoisted(() => {
  const state = { reads: [] as { fields: Record<string, unknown>; where: unknown }[], found: [] as unknown[] };
  const db = {
    selectDistinct: (fields: Record<string, unknown>) => ({
      from: () => ({
        where: async (where: unknown) => {
          state.reads.push({ fields, where });
          return state.found;
        },
      }),
    }),
  };
  return { state, db };
});
vi.mock("../../db/db", () => ({ db: fake.db }));

import { shipmentClaimRepository } from "../../repositories/shipmentClaim.repository";

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const [A, B] = ["7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c01", "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c02"];
const dialect = new PgDialect();
const sent = (piece: unknown) => dialect.sqlToQuery(piece as SQL);

beforeEach(() => {
  fake.state.reads = [];
  fake.state.found = [];
});

describe("shipmentIdsWithOpenClaims", () => {
  it("reads the company's live claims open, notified or with the insurer on these shipments, each shipment once", async () => {
    fake.state.found = [{ shipmentId: A }];
    await expect(shipmentClaimRepository.shipmentIdsWithOpenClaims(COMPANY, [A, B])).resolves.toEqual([A]);
    const [read] = fake.state.reads;
    expect(Object.keys(read!.fields)).toEqual(["shipmentId"]);
    expect(sent(read!.where)).toEqual({
      sql: '("shipment_claim"."company_id" = $1 and "shipment_claim"."deleted_at" is null and "shipment_claim"."status" in ($2, $3, $4) and "shipment_claim"."shipment_id" in ($5, $6))',
      params: [COMPANY, "open", "notified", "with_insurer", A, B],
      typings: expect.anything(),
    });
  });

  it("reads nothing for no shipments", async () => {
    await expect(shipmentClaimRepository.shipmentIdsWithOpenClaims(COMPANY, [])).resolves.toEqual([]);
    expect(fake.state.reads).toEqual([]);
  });
});
