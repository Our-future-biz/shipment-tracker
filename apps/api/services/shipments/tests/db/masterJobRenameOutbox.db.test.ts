import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

const renameCosts = vi.hoisted(() => vi.fn());
vi.mock("~encore/clients", () => ({ auth: { userLookup: async ({ ids }: { ids: string[] }) => ({ users: ids.map((id) => ({ id, name: "Eva", email: "eva@test.cz", role: "manager" })) }) }, invoicing: { _internalRenameMasterJobContainers: renameCosts } }));

import { db } from "../../db/db";
import { masterJobRepository } from "../../repositories/masterJob.repository";
import { masterJobRenameOutboxRepository as outbox } from "../../repositories/masterJobRenameOutbox.repository";
import { masterJobRenameOutboxTable } from "../../schemas/masterJobRenameOutbox.schema";
import { deliverContainerRenames, renameContainersInTurn } from "../../services/masterJobRenames.service";

// The corrected container numbers owed to Invoicing against the shipments database: those of one master job reach it in
// the order they were made, whatever fails on the way.

const [A, B, C] = ["MSKU1234565", "TCLU1234568", "CSQU3054383"];
const BY = { userId: randomUUID(), role: "manager" };

async function newMasterJob() {
  const companyId = randomUUID();
  const { id } = await masterJobRepository.createWithMczNumber(companyId, "", { freightMode: "Sea Freight", tradeDirection: "Export", loadType: "Consolidation" });
  return { id, companyId };
}
const correct = (mj: { id: string; companyId: string }, from: string, to: string) => db.transaction((tx) => renameContainersInTurn(tx, mj, new Map([[to, from]]), BY));
const rowsOf = (id: string) => db.select().from(masterJobRenameOutboxTable).where(eq(masterJobRenameOutboxTable.masterJobId, id));

describe("the container numbers owed to Invoicing", () => {
  it("wait behind an earlier one of the same master job, and not behind another's", async () => {
    const [mj, other] = [await newMasterJob(), await newMasterJob()];
    await correct(mj, A, B);
    await correct(mj, B, C);
    await correct(other, A, B);
    const [first] = await outbox.claimDue(10, mj.id);
    expect(first!.renames).toEqual([{ from: A, to: B }]);
    expect(await outbox.claimDue(10, mj.id)).toEqual([]);
    expect(await outbox.claimDue(10, other.id)).toHaveLength(1);
    await outbox.markSent(first!.id, first!.attempts);
    expect((await outbox.claimDue(10, mj.id)).map((r) => r.renames)).toEqual([[{ from: B, to: C }]]);
  });

  it("go once more under the same change id when Invoicing was down, and a refused one is kept, with those after it", async () => {
    const mj = await newMasterJob();
    await correct(mj, A, B);
    await correct(mj, B, C);
    const [owed] = (await rowsOf(mj.id)).filter((r) => r.renames[0]!.from === A);
    const due = () => db.update(masterJobRenameOutboxTable).set({ nextAttemptAt: new Date(0) }).where(eq(masterJobRenameOutboxTable.id, owed!.id));
    renameCosts.mockRejectedValue(Object.assign(new Error("no such master job"), { code: "not_found" }));
    await deliverContainerRenames(mj.id);
    await due();
    await deliverContainerRenames(mj.id);
    expect((await rowsOf(mj.id)).map((r) => r.status)).toEqual(["pending", "pending"]);
    renameCosts.mockResolvedValue(undefined);
    await due();
    await deliverContainerRenames(mj.id);
    expect(renameCosts.mock.calls.map(([r]) => [r.changeId === owed!.id, r.renames[0].from])).toEqual([[true, A], [true, A], [true, A], [false, B]]);
    // Each says when it was made, however late it goes.
    const rows = await rowsOf(mj.id);
    expect(renameCosts.mock.calls.every(([r]) => r.correctedAt === rows.find((o) => o.id === r.changeId)!.createdAt.toISOString())).toBe(true);
    expect((await rowsOf(mj.id)).map((r) => r.status)).toEqual(["sent", "sent"]);
  });
});
