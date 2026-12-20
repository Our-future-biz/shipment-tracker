import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { db } from "../../db/db";
import { STALE_PENDING_MINUTES } from "../../lib/managersLimits";
import { consignmentRepository } from "../../repositories/consignment.repository";
import { jobMissRepository } from "../../repositories/jobMiss.repository";
import { jobRunRepository } from "../../repositories/jobRun.repository";
import { truckingOutboxRepository } from "../../repositories/truckingOutbox.repository";

// What Trucking → Managers asks every minute, over a long history (Owl Council 4, K36): the few in work are found by
// their own indexes, never by reading every consignment the company ever had. The size is 5,000 finished consignments;
// TRUCKING_VOLUME=100000 takes the council's. Runs only under `encore test` (TRUCKING_DB_TESTS=1 encore test
// services/trucking/tests/db/volume.db.test.ts). Its rows are its own company's and are removed at the end.

const SIZE = Number(process.env.TRUCKING_VOLUME ?? 5_000);
const LIVE = 40;
const company = randomUUID();

const seed = (from: number, to: number, status: string, at: string) => sql`
  INSERT INTO trucking_consignment (company_id, ref, shipment_id, customer_id, customer_name, status, pickup_date, pickup, delivery, load, picked_up_at, delivered_at, pod_received_at, ready_to_bill_at)
  SELECT ${company}, 'TCZ2098' || lpad(n::text, 6, '0'), gen_random_uuid(), gen_random_uuid(), 'Alfa', ${status}, ${at}::date - (n % 900), '{"city":"Praha"}', '{"city":"Brno"}', '{"pieces":1}',
    CASE WHEN ${status} = 'READY_TO_BILL' THEN now() END, CASE WHEN ${status} = 'READY_TO_BILL' THEN now() END, CASE WHEN ${status} = 'READY_TO_BILL' THEN now() END, CASE WHEN ${status} = 'READY_TO_BILL' THEN now() END
  FROM generate_series(${from}::int, ${to}::int) n`;

describe.skipIf(!process.env.TRUCKING_DB_TESTS)("the managers' reads over a long history", () => {
  beforeAll(async () => {
    await db.execute(seed(1, SIZE, "READY_TO_BILL", "2026-11-30"));
    await db.execute(seed(SIZE + 1, SIZE + LIVE, "BOOKED", "2026-12-18"));
    // Three updates of each, sent long ago; never due, and one finished consignment's failed.
    await db.execute(sql`
      INSERT INTO trucking_outbox (company_id, consignment_id, shipment_id, kind, payload, acting_user_id, acting_role, status, sent_at, next_attempt_at)
      SELECT company_id, id, shipment_id, 'billing', '{}', ${randomUUID()}, 'user', 'sent', now() - interval '13 months', now() + interval '1 year'
      FROM trucking_consignment, generate_series(1, 3) WHERE company_id = ${company}`);
    await db.execute(sql`UPDATE trucking_outbox SET status = 'failed', sent_at = NULL WHERE id = (SELECT x.id FROM trucking_outbox x JOIN trucking_consignment c ON c.id = x.consignment_id WHERE x.company_id = ${company} AND c.ref = 'TCZ2098000001' LIMIT 1)`);
    await db.execute(sql`ANALYZE trucking_consignment, trucking_outbox`);
  }, 600_000);

  afterAll(async () => {
    await db.execute(sql`DELETE FROM trucking_outbox WHERE company_id = ${company}`);
    await db.execute(sql`DELETE FROM trucking_consignment WHERE company_id = ${company}`);
  }, 600_000);

  it("find what is in work without reading the history", async () => {
    const query = consignmentRepository.inWorkQuery(company, {}, STALE_PENDING_MINUTES);
    const { rows } = await db.execute<{ "QUERY PLAN": string }>(sql`EXPLAIN (ANALYZE, TIMING OFF) ${query.getSQL()}`);
    const plan = rows.map((r) => r["QUERY PLAN"]).join("\n");
    expect(plan).not.toMatch(/Seq Scan on trucking_(consignment|outbox)/);
    expect(plan).toContain("trucking_consignment_in_work_idx");
    // The plan is the proof of speed: a time measured here would hang on how busy the machine is.
    const found = await query;
    // The live ones, and the billed one whose update failed.
    expect(found).toHaveLength(LIVE + 1);
  });

  it("find the updates not sent", async () => {
    expect(await truckingOutboxRepository.unsentByConsignment(company, STALE_PENDING_MINUTES)).toMatchObject([{ ref: "TCZ2098000001", failed: 1 }]);
  });

  it("remove the updates sent over a year ago in batches, and keep those of a job with one still owed (K34)", async () => {
    expect(await truckingOutboxRepository.removeSent(company, new Date(Date.now() - 400 * 86_400_000), 1_000)).toBe(0);
    const cut = new Date(Date.now() - 366 * 86_400_000);
    expect(await truckingOutboxRepository.removeSent(company, cut, 1_000)).toBe(1_000);
    let removed = 1_000;
    for (let n = 1; n > 0; removed += n) n = await truckingOutboxRepository.removeSent(company, cut, 50_000);
    expect(removed).toBe((SIZE + LIVE - 1) * 3);
    const { rows } = await db.execute<{ status: string }>(sql`SELECT status FROM trucking_outbox WHERE company_id = ${company} ORDER BY status`);
    expect(rows.map((r) => r.status)).toEqual(["failed", "sent", "sent"]);
  }, 600_000);
});

describe.skipIf(!process.env.TRUCKING_DB_TESTS)("how a scheduled job last ran", () => {
  it("keeps its place, is told of once, and may be told again after a good run", async () => {
    const at = new Date();
    await jobRunRepository.failed("vat", "down", at);
    await jobRunRepository.expect(["vat"], new Date(0));
    const row = async () => (await jobRunRepository.all()).find((r) => r.job === "vat")!;
    expect(await row()).toMatchObject({ lastError: "down", lastFailedAt: at });
    await jobRunRepository.ok("vat", at);
    expect(await row()).toMatchObject({ lastOkAt: at, lastError: "", toldAt: null });
    expect([await jobRunRepository.claimTelling("vat", at), await jobRunRepository.claimTelling("vat", at)]).toEqual([true, false]);
    await jobRunRepository.ok("vat", at);
    expect(await jobRunRepository.claimTelling("vat", at)).toBe(true);
    // A telling that reached nobody gives its claim back.
    await jobRunRepository.untell("vat");
    expect(await jobRunRepository.claimTelling("vat", at)).toBe(true);
  });
});

describe.skipIf(!process.env.TRUCKING_DB_TESTS)("the companies a daily job went without", () => {
  it("are kept from the first run that missed them until a run does them, and each is told of once", async () => {
    const a: string = randomUUID();
    const b: string = randomUUID();
    const first = new Date("2026-12-17T02:00:00Z");
    const lastOk = new Date("2026-12-16T02:00:00Z");
    const ofJob = async () => (await jobMissRepository.untold()).filter((m) => m.job === "accrual" && [a, b].includes(m.companyId));
    await jobMissRepository.settle("accrual", [a, b, a], lastOk, first);
    // Missed again: when it began stays.
    await jobMissRepository.settle("accrual", [a, b], new Date("2026-12-17T02:00:00Z"), new Date("2026-12-18T02:00:00Z"));
    expect((await jobMissRepository.of(a)).filter((m) => m.job === "accrual")).toMatchObject([{ missedSince: first, lastOkAt: lastOk, toldAt: null }]);
    expect([await jobMissRepository.claimTelling("accrual", a, first), await jobMissRepository.claimTelling("accrual", a, first)]).toEqual([true, false]);
    expect((await ofJob()).map((m) => m.companyId)).toEqual([b]);
    await jobMissRepository.untell("accrual", a);
    expect(await ofJob()).toHaveLength(2);
    // A run that did b: its row goes, a's stays.
    await jobMissRepository.settle("accrual", [a], null, new Date());
    expect((await ofJob()).map((m) => m.companyId)).toEqual([a]);
    await jobMissRepository.settle("accrual", [], null, new Date());
    expect(await ofJob()).toEqual([]);
  });
});
