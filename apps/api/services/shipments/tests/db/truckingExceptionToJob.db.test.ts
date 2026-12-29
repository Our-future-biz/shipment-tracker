import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";

vi.mock("~encore/clients", () => ({ auth: {}, customers: {}, invoicing: {}, quotes: {}, warehouse: { _internalPickupPlates: async () => ({ jobs: [] }) } }));
vi.mock("../../topics", () => ({ shipmentDeleted: { publish: vi.fn() }, shipmentPartiesChanged: { publish: vi.fn() } }));
const users = vi.hoisted(() => ({ jan: "", eva: "" }));
vi.mock("../../../../lib/companyUsers", async (original) => ({
  ...(await original<object>()),
  companyUsers: async () => [
    { id: users.jan, email: "jan@firma.cz", displayName: "Jan" },
    { id: users.eva, email: "eva@firma.cz", displayName: "Eva" },
  ],
  userEmailOf: async () => "dispatch@firma.cz",
}));

import { db } from "../../db/db";
import { shipmentTable } from "../../schemas/shipment.schema";
import { shipmentClaimTable } from "../../schemas/shipmentClaim.schema";
import { shipmentAuditTable } from "../../schemas/shipmentAudit.schema";
import { shipmentCommentTable } from "../../schemas/shipmentComment.schema";
import { truckingExceptionToJob } from "../../services/truckingException.service";
import { QUOTE_LINE_REPLACED_FIELD, quoteLinesReplacedToJob } from "../../services/truckingQuoteLines.service";

// Migration 0116 against the shipments database (Owl Council 3, S5): an exception recorded in Trucking on its
// job - the cargo claim it opens or joins, the chat line, once per exception. Runs only under `encore test`
// (SHIPMENTS_DB_TESTS=1 encore test services/shipments/tests/db).

users.jan = randomUUID();
users.eva = randomUUID();
const DISPATCHER = randomUUID();

const newShipment = async () => {
  const companyId = randomUUID();
  const [row] = await db
    .insert(shipmentTable)
    .values({ companyId, jobNumber: "CZ00000001", tradeDirection: "Import", personInCharge: "jan@firma.cz", salesPerson: "eva@firma.cz" })
    .returning();
  return row!;
};
const req = (shipmentId: string, over = {}) => ({
  shipmentId,
  exceptionId: randomUUID(),
  kind: "DAMAGE",
  failedReason: null,
  label: "Damage",
  consignmentRef: "TCZ2026000017",
  pieces: 2,
  note: "crushed",
  ...over,
});
const claimsOf = (s: { id: string; companyId: string }) =>
  db.select().from(shipmentClaimTable).where(and(eq(shipmentClaimTable.shipmentId, s.id), eq(shipmentClaimTable.companyId, s.companyId)));
const chatOf = (s: { id: string }) => db.select().from(shipmentCommentTable).where(eq(shipmentCommentTable.shipmentId, s.id));

describe("an exception from Trucking on its job", () => {
  it("a damage opens a cargo claim looked after by the Person in Charge and tags the job's people, once", async () => {
    const s = await newShipment();
    const actor = { userID: DISPATCHER, companyID: s.companyId, role: "user" };
    const damage = req(s.id);
    const first = await truckingExceptionToJob(actor, damage);
    expect(first).toMatchObject({ posted: true, claimOpened: true });
    const [claim] = await claimsOf(s);
    expect(claim).toMatchObject({ id: first.claimId, kind: "cargo", cargoState: "Damaged", status: "open", ownerUserId: users.jan, truckingCargoExceptionId: damage.exceptionId, note: "Damage on TCZ2026000017, 2 colli: crushed" });
    const [line] = await chatOf(s);
    expect(line).toMatchObject({ authorId: DISPATCHER, mentionedUserIds: [users.jan, users.eva] });
    expect(line!.message).toMatch(/^Trucking exception on TCZ2026000017: Damage, 2 colli — crushed\nA cargo claim is opened on the job/);

    // Sent again: nothing more, the same claim.
    expect(await truckingExceptionToJob(actor, damage)).toEqual({ posted: false, claimId: first.claimId, claimOpened: true });
    expect(await claimsOf(s)).toHaveLength(1);
    expect(await chatOf(s)).toHaveLength(1);
  });

  it("a shortage on a job with an open cargo claim joins it; a waiting time opens none", async () => {
    const s = await newShipment();
    const actor = { userID: DISPATCHER, companyID: s.companyId, role: "user" };
    const first = await truckingExceptionToJob(actor, req(s.id));
    const shortage = req(s.id, { kind: "SHORTAGE", label: "Shortage", pieces: 1 });
    const before = (await claimsOf(s))[0]!;
    const short = await truckingExceptionToJob(actor, shortage);
    expect(short).toEqual({ posted: true, claimId: first.claimId, claimOpened: false });
    // Sent again, and as if its chat line had not come through: added to the claim once.
    expect(await truckingExceptionToJob(actor, shortage)).toEqual({ posted: false, claimId: first.claimId, claimOpened: false });
    await db.delete(shipmentAuditTable).where(and(eq(shipmentAuditTable.shipmentId, s.id), eq(shipmentAuditTable.field, "truckingExceptionTold"), eq(shipmentAuditTable.oldValue, shortage.exceptionId)));
    expect(await truckingExceptionToJob(actor, shortage)).toEqual({ posted: true, claimId: first.claimId, claimOpened: false });
    const after = (await claimsOf(s))[0]!;
    expect(after).toMatchObject({ cargoState: "Damaged", note: "Damage on TCZ2026000017, 2 colli: crushed\nShortage on TCZ2026000017, 1 colli: crushed" });
    // A claim window opened before it is then refused, not written over it.
    expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());
    const added = await db.select().from(shipmentAuditTable).where(and(eq(shipmentAuditTable.shipmentId, s.id), eq(shipmentAuditTable.field, "claimFromTrucking")));
    expect(added.map((l) => [l.oldValue, l.newValue, l.userId])).toEqual([[shortage.exceptionId, "Cargo claim (Damaged): Shortage on TCZ2026000017, 1 colli: crushed", DISPATCHER]]);
    const waiting = await truckingExceptionToJob(actor, req(s.id, { kind: "WAITING_TIME", label: "Waiting time 45 min", pieces: null, note: "" }));
    expect(waiting).toEqual({ posted: true, claimId: null, claimOpened: false });
    expect(await claimsOf(s)).toHaveLength(1);
    expect((await chatOf(s)).map((c) => c.message.split("\n")[1])).toEqual(
      expect.arrayContaining(["Added to the job's open cargo claim (Claim tab). Tell the customer, and notify the carrier within the claim period."]),
    );
  });

  it("two damages on one job recorded at the same moment open one cargo claim, and the other joins it (Test Council S12-14)", async () => {
    const s = await newShipment();
    const actor = { userID: DISPATCHER, companyID: s.companyId, role: "user" };
    const results = await Promise.all([
      truckingExceptionToJob(actor, req(s.id)),
      truckingExceptionToJob(actor, req(s.id, { consignmentRef: "TCZ2026000018", kind: "SHORTAGE", label: "Shortage", pieces: 1 })),
    ]);
    const claims = await claimsOf(s);
    expect(claims).toHaveLength(1);
    expect(results.map((r) => r.claimId)).toEqual([claims[0]!.id, claims[0]!.id]);
    // One of the two opened it; the other was added to it.
    expect(results.map((r) => r.claimOpened).sort()).toEqual([false, true]);
    expect(await chatOf(s)).toHaveLength(2);
    // Both are written on it.
    expect(claims[0]!.note.split("\n").sort()).toEqual(["Damage on TCZ2026000017, 2 colli: crushed", "Shortage on TCZ2026000018, 1 colli: crushed"]);
  });

  it("a shortage delivered twice at the same moment is added to the open claim once", async () => {
    const s = await newShipment();
    const actor = { userID: DISPATCHER, companyID: s.companyId, role: "user" };
    await truckingExceptionToJob(actor, req(s.id));
    const shortage = req(s.id, { kind: "SHORTAGE", label: "Shortage", pieces: 1 });
    await Promise.all([truckingExceptionToJob(actor, shortage), truckingExceptionToJob(actor, shortage)]);
    expect((await claimsOf(s)).map((c) => c.note)).toEqual(["Damage on TCZ2026000017, 2 colli: crushed\nShortage on TCZ2026000017, 1 colli: crushed"]);
  });

  it("one exception delivered twice at the same moment posts one chat line, opens one claim, and both answers say this exception opened it", async () => {
    const s = await newShipment();
    const actor = { userID: DISPATCHER, companyID: s.companyId, role: "user" };
    const damage = req(s.id);
    const results = await Promise.all([truckingExceptionToJob(actor, damage), truckingExceptionToJob(actor, damage)]);
    const claims = await claimsOf(s);
    expect(claims).toHaveLength(1);
    expect(results.map((r) => r.claimId)).toEqual([claims[0]!.id, claims[0]!.id]);
    expect(results.map((r) => r.claimOpened)).toEqual([true, true]);
    const chat = await chatOf(s);
    expect(chat).toHaveLength(1);
    // The job's people are tagged once, by the one line.
    expect(chat[0]!.mentionedUserIds).toEqual([users.jan, users.eva]);
    expect(results.map((r) => r.posted).sort()).toEqual([false, true]);
    const told = await db.select().from(shipmentAuditTable).where(and(eq(shipmentAuditTable.shipmentId, s.id), eq(shipmentAuditTable.field, "truckingExceptionTold")));
    expect(told).toHaveLength(1);
  });

  it("a waiting time delivered twice at the same moment posts one chat line", async () => {
    const s = await newShipment();
    const actor = { userID: DISPATCHER, companyID: s.companyId, role: "user" };
    const waiting = req(s.id, { kind: "WAITING_TIME", label: "Waiting time 45 min", pieces: null, note: "" });
    await Promise.all([truckingExceptionToJob(actor, waiting), truckingExceptionToJob(actor, waiting)]);
    expect(await chatOf(s)).toHaveLength(1);
    expect(await claimsOf(s)).toHaveLength(0);
  });

  it("the quote lines Trucking replaced, told twice at the same moment, are each one line of the job's history", async () => {
    const s = await newShipment();
    const actor = { userID: DISPATCHER, companyID: s.companyId, role: "user" };
    const line = (description: string) => ({ id: randomUUID(), side: "selling" as const, quoteNumber: "QCZROAD20261128001", description, amount: 1000, currency: "CZK" });
    const push = { shipmentId: s.id, by: "TCZ2026000012", lines: [line("Fuel surcharge 10 %"), line("Road toll")] };
    const answers = await Promise.all([quoteLinesReplacedToJob(actor, push), quoteLinesReplacedToJob(actor, push)]);
    expect(answers.map((a) => a.written).sort()).toEqual([0, 2]);
    const rows = await db.select().from(shipmentAuditTable).where(and(eq(shipmentAuditTable.shipmentId, s.id), eq(shipmentAuditTable.field, QUOTE_LINE_REPLACED_FIELD)));
    expect(rows).toHaveLength(2);
  });

  it("the database keeps one claim per exception", async () => {
    const s = await newShipment();
    const exceptionId = randomUUID();
    const row = { companyId: s.companyId, shipmentId: s.id, kind: "cargo" as const, status: "open" as const, truckingCargoExceptionId: exceptionId };
    await db.insert(shipmentClaimTable).values(row);
    await expect(db.insert(shipmentClaimTable).values(row)).rejects.toThrow();
  });
});
