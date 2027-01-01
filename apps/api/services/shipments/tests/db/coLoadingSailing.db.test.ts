import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { and, asc, eq } from "drizzle-orm";

import { db } from "../../db/db";
import { constraintOf, isUniqueViolation } from "../../../../lib/db/errors";
import { coLoadingSailingRepository as repo, SailingChangedMeanwhile } from "../../repositories/coLoadingSailing.repository";
import { coLoadingBoxCostChangeTable as changes, coLoadingBoxCostTable as costs } from "../../schemas/coLoadingBoxCost.schema";
import { coLoadingSailingTable as sailings, type CoLoadingSailingRecord } from "../../schemas/coLoadingSailing.schema";
import { coLoadingSailingShipmentTable as links } from "../../schemas/coLoadingSailingShipment.schema";
import { coLoadingServiceTable } from "../../schemas/coLoadingService.schema";
import { containerTable } from "../../schemas/container.schema";
import { shipmentTable } from "../../schemas/shipment.schema";
import { masterJobTable } from "../../schemas/masterJob.schema";
import { coLoadingSettingRepository } from "../../repositories/coLoadingSetting.repository";
import { coLoadingLogRepository } from "../../repositories/coLoadingLog.repository";
import { masterJobRepository } from "../../repositories/masterJob.repository";
import { shipmentRepository } from "../../repositories/shipment.repository";
import { shipmentCommentRepository } from "../../repositories/shipmentComment.repository";

// The SQL a sailing's box and Edit sailing rely on (migrations 0098-0110), against the shipments
// database: linking all or none under the one live link per shipment, a move that says where the
// shipment went and why, taking a shipment off by hand or because it was deleted, Edit sailing
// written with its record of changes under the sailing's lock, a link and a removal of the sailing
// one after the other under that lock, the stage, the "told that it is over" mark, the waiting
// shipments and the one sailing per Master Job. Every row belongs to the test's own company. Runs
// only under `encore test` (SHIPMENTS_DB_TESTS=1 encore test services/shipments/tests/db).

const NOBODY = { id: null, name: "" };
const JANA = { id: randomUUID(), name: "Jana Nová" };
const EVA = { id: randomUUID(), name: "Eva Malá" };
// A link or a move judged as on an open sailing: its links keep no reason.
const open = () => "";

const newSailing = async (companyId: string, more: Partial<typeof sailings.$inferInsert> = {}) => {
  const [row] = await db
    .insert(sailings)
    .values({ companyId, serviceId: randomUUID(), vessel: "WEEK 51", voyage: "", pol: "Shanghai (CNSHA)", pod: "Hamburg (DEHAM)", hub: "Praha (CZPRG)", containerType: "40' HC", ...more })
    .returning();
  return row!;
};
const newShipment = async (companyId: string, more: Partial<typeof shipmentTable.$inferInsert> = {}) => {
  const [row] = await db.insert(shipmentTable).values({ companyId, jobNumber: `CZLCL${randomUUID().slice(0, 8)}`, tradeDirection: "Import", ...more }).returning();
  return row!;
};
const linksOf = (companyId: string) => db.select().from(links).where(eq(links.companyId, companyId)).orderBy(asc(links.createdAt), asc(links.id));
const live = async (companyId: string) => (await linksOf(companyId)).filter((l) => l.deletedAt === null).map((l) => [l.sailingId, l.shipmentId]);
const recordOf = (sailingId: string, companyId: string) =>
  db.select().from(changes).where(and(eq(changes.companyId, companyId), eq(changes.sailingId, sailingId))).orderBy(asc(changes.kind));
const sailingRow = async (id: string) => (await db.select().from(sailings).where(eq(sailings.id, id)))[0]!;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("linking shipments to a sailing", () => {
  it("links all of them, or none when one is on a sailing already", async () => {
    const companyId = randomUUID();
    const [x, y] = [await newSailing(companyId), await newSailing(companyId)];
    const [s1, s2, s3] = [randomUUID(), randomUUID(), randomUUID()];
    expect(await repo.link(x.id, [s2], companyId, JANA, open)).toBe("linked");
    // s2 is on x: linking s1 and s2 to y links neither.
    expect(await repo.link(y.id, [s1, s2], companyId, EVA, open)).toBe("taken");
    expect(await live(companyId)).toEqual([[x.id, s2]]);
    expect(await repo.link(y.id, [s1, s3], companyId, EVA, open)).toBe("linked");
    expect((await live(companyId)).sort()).toEqual([[x.id, s2], [y.id, s1], [y.id, s3]].sort());
    expect((await linksOf(companyId)).find((l) => l.shipmentId === s1)).toMatchObject({ createdById: EVA.id, createdByName: "Eva Malá" });
  });

  it("keeps the note the judge gives, judged on the sailing as it is under its lock, and links nothing when it refuses", async () => {
    const companyId = randomUUID();
    const x = await newSailing(companyId, { stage: "closed" });
    const shipment = randomUUID();
    let seen: string | null = null;
    const refuse = (now: CoLoadingSailingRecord) => {
      seen = now.stage;
      throw new Error("refused");
    };
    await expect(repo.link(x.id, [shipment], companyId, JANA, refuse)).rejects.toThrow("refused");
    expect(seen).toBe("closed");
    expect(await live(companyId)).toEqual([]);
    expect(await repo.link(x.id, [shipment], companyId, JANA, () => "Carrier took it late")).toBe("linked");
    expect((await linksOf(companyId))[0]).toMatchObject({ linkedNote: "Carrier took it late" });
  });

  it("links nothing to a sailing that is removed, or another company's", async () => {
    const [companyId, other] = [randomUUID(), randomUUID()];
    const x = await newSailing(companyId);
    expect(await repo.link(x.id, [randomUUID()], other, JANA, open)).toBe("gone");
    await repo.removeJudged(x.id, companyId, NOBODY, () => undefined);
    expect(await repo.link(x.id, [randomUUID()], companyId, JANA, open)).toBe("gone");
    expect(await linksOf(companyId)).toEqual([]);
    expect(await linksOf(other)).toEqual([]);
  });

  it("waits for a removal of the sailing that holds its lock, and then links nothing to it", async () => {
    const companyId = randomUUID();
    const x = await newSailing(companyId);
    let linking: Promise<unknown> | null = null;
    let settled = false;
    // A removal holds the sailing's lock while it judges what the sailing holds, then removes it.
    await db.transaction(async (tx) => {
      await tx.select({ id: sailings.id }).from(sailings).where(eq(sailings.id, x.id)).for("update");
      linking = repo.link(x.id, [randomUUID()], companyId, JANA, open).finally(() => (settled = true));
      await pause(300);
      expect(settled).toBe(false);
      await tx.update(sailings).set({ deletedAt: new Date() }).where(eq(sailings.id, x.id));
    });
    expect(await linking).toBe("gone");
    expect(await live(companyId)).toEqual([]);
  });

  it("is seen by a removal that comes after it: the sailing is not removed with a shipment on it", async () => {
    const companyId = randomUUID();
    const x = await newSailing(companyId);
    const shipment = await newShipment(companyId);
    let removing: Promise<unknown> | null = null;
    let seen: number | null = null;
    // A link holds the sailing's lock (for share) while it writes; the removal waits, then counts the shipment.
    await db.transaction(async (tx) => {
      await tx.select({ id: sailings.id }).from(sailings).where(eq(sailings.id, x.id)).for("share");
      removing = repo.removeJudged(x.id, companyId, NOBODY, (linked) => {
        seen = linked;
        if (linked > 0) throw new Error("holds a shipment");
      });
      await pause(300);
      expect(seen).toBeNull();
      await tx.insert(links).values({ companyId, sailingId: x.id, shipmentId: shipment.id, createdByName: "Jana Nová" });
    });
    await expect(removing).rejects.toThrow("holds a shipment");
    expect(seen).toBe(1);
    expect((await sailingRow(x.id)).deletedAt).toBeNull();
  });

  it("keeps one company's links from another's: the same shipment id is free in another company", async () => {
    const [companyId, other] = [randomUUID(), randomUUID()];
    const [x, y] = [await newSailing(companyId), await newSailing(other)];
    const shipment = randomUUID();
    expect(await repo.link(x.id, [shipment], companyId, JANA, open)).toBe("linked");
    expect(await repo.link(y.id, [shipment], other, JANA, open)).toBe("linked");
    // The other company takes nothing of this one's off, though it names the sailing and the shipment.
    expect(await repo.unlink(x.id, shipment, other, JANA)).toBe(false);
    expect(await repo.dropDeletedShipment(shipment, other, { id: JANA.id, name: JANA.name })).toBe(y.id);
    expect(await live(companyId)).toEqual([[x.id, shipment]]);
  });

  it("finds no sailing by an id that is none, never the database's error", async () => {
    const companyId = randomUUID();
    const x = await newSailing(companyId);
    expect(await repo.get("WEEK 51", companyId)).toBeNull();
    expect((await repo.get(x.id.toUpperCase(), companyId))?.id).toBe(x.id);
    expect(await repo.get(x.id, randomUUID())).toBeNull();
  });

  it("names only a live sailing as the one a shipment is on", async () => {
    const companyId = randomUUID();
    const x = await newSailing(companyId);
    const shipment = randomUUID();
    await repo.link(x.id, [shipment], companyId, JANA, open);
    expect((await repo.sailingsOf([shipment], companyId)).map((l) => l.sailingId)).toEqual([x.id]);
    // A link left on a removed sailing (before links waited for its lock) puts the shipment on none.
    await db.update(sailings).set({ deletedAt: new Date() }).where(eq(sailings.id, x.id));
    expect(await repo.sailingsOf([shipment], companyId)).toEqual([]);
    expect(await repo.sailingsOf([shipment], randomUUID())).toEqual([]);
  });
});

describe("moving a shipment to another sailing", () => {
  it("takes it off the first, saying where it went and why, and links it to the second, in one turn", async () => {
    const companyId = randomUUID();
    const [x, y] = [await newSailing(companyId), await newSailing(companyId)];
    const shipment = randomUUID();
    await repo.link(x.id, [shipment], companyId, JANA, open);
    expect(await repo.move(x.id, y.id, shipment, companyId, EVA, "Box full, rolled to next week", open)).toBe("moved");
    const [left, now] = await linksOf(companyId);
    expect(left).toMatchObject({ sailingId: x.id, removedReason: "moved", movedToSailingId: y.id, removedNote: "Box full, rolled to next week", removedById: EVA.id, removedByName: "Eva Malá" });
    expect(left!.deletedAt).not.toBeNull();
    expect(now).toMatchObject({ sailingId: y.id, shipmentId: shipment, deletedAt: null, createdByName: "Eva Malá", linkedNote: "" });
    // It is no longer on the first sailing: moving it from there again finds nothing, and writes nothing.
    expect(await repo.move(x.id, y.id, shipment, companyId, EVA, "again", open)).toBe("not_on_it");
    expect(await linksOf(companyId)).toHaveLength(2);
  });

  it("hands the judge both sailings as they are under their lock - a removed target as none - and writes nothing when it refuses", async () => {
    const companyId = randomUUID();
    const [x, y] = [await newSailing(companyId), await newSailing(companyId, { stage: "closed" })];
    const shipment = randomUUID();
    await repo.link(x.id, [shipment], companyId, JANA, open);
    const seen: [string, string | null][] = [];
    const judge = (from: CoLoadingSailingRecord, to: CoLoadingSailingRecord | null) => {
      seen.push([from.id, to?.stage ?? null]);
      if (!to) throw new Error("no target");
      return "Box full";
    };
    expect(await repo.move(x.id, y.id, shipment, companyId, EVA, "Box full", judge)).toBe("moved");
    expect((await live(companyId))[0]).toEqual([y.id, shipment]);
    expect((await linksOf(companyId)).find((l) => l.deletedAt === null)).toMatchObject({ linkedNote: "Box full" });
    const z = await newSailing(companyId);
    await repo.removeJudged(z.id, companyId, NOBODY, () => undefined);
    await expect(repo.move(y.id, z.id, shipment, companyId, EVA, "again", judge)).rejects.toThrow("no target");
    expect(seen).toEqual([[x.id, "closed"], [y.id, null]]);
    expect(await live(companyId)).toEqual([[y.id, shipment]]);
    // Nor from a sailing that is gone.
    expect(await repo.move(z.id, y.id, shipment, companyId, EVA, "x", open)).toBe("gone");
  });
});

describe("taking a shipment off a sailing", () => {
  it("by hand records who did it; it can then be linked again, and a deleted shipment leaves its box saying why", async () => {
    const companyId = randomUUID();
    const [x, y] = [await newSailing(companyId), await newSailing(companyId)];
    const shipment = randomUUID();
    await repo.link(x.id, [shipment], companyId, JANA, open);
    expect(await repo.unlink(x.id, shipment, companyId, EVA)).toBe(true);
    expect(await repo.unlink(x.id, shipment, companyId, EVA)).toBe(false);
    expect((await linksOf(companyId))[0]).toMatchObject({ removedReason: "removed", removedById: EVA.id, removedByName: "Eva Malá" });
    // Off every sailing: a deleted shipment has no box to leave.
    expect(await repo.dropDeletedShipment(shipment, companyId, { id: null, name: "" })).toBeNull();
    expect(await repo.link(y.id, [shipment], companyId, JANA, open)).toBe("linked");
    // The sailing it left, whose box is now lighter.
    expect(await repo.dropDeletedShipment(shipment, companyId, { id: JANA.id, name: JANA.name })).toBe(y.id);
    const [, second] = await linksOf(companyId);
    expect(second).toMatchObject({ sailingId: y.id, removedReason: "shipment_deleted", removedByName: "Jana Nová" });
    expect(await live(companyId)).toEqual([]);
  });
});

describe("Edit sailing", () => {
  // The sailing's own facts as they are: these edits leave them alone.
  const factsOf = (now: CoLoadingSailingRecord) => ({ vessel: now.vessel, voyage: now.voyage, pol: now.pol, pod: now.pod, hub: now.hub, containerType: now.containerType });
  const twoContainers = (now: CoLoadingSailingRecord) => ({ facts: factsOf(now), changes: [{ kind: "containers", oldAmount: now.containerCount, newAmount: 2, oldNote: "", newNote: "" }] });

  it("keeps the hours and the documents cut-off of a page opened before they were there, and refuses over a colleague's (Council Outlay 19, K12)", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId, { cutoffDate: "2026-12-05" });
    const shown = { ...factsOf(s), containerCount: 1, cutoffDate: "2026-12-05", departureDate: null };
    const judge = (now: CoLoadingSailingRecord) => ({ facts: factsOf(now), changes: [] });
    expect(await repo.setDetailsRecorded(s.id, companyId, { containerCount: 1, cutoffDate: "2026-12-05", cutoffTime: "14:00", docsCutoffDate: "2026-12-04", docsCutoffTime: "12:00" }, EVA, judge, shown)).toMatchObject({ cutoffTime: "14:00", docsCutoffDate: "2026-12-04", docsCutoffTime: "12:00" });
    expect(await repo.setDetailsRecorded(s.id, companyId, { containerCount: 2, cutoffDate: "2026-12-05" }, EVA, judge, shown)).toMatchObject({ containerCount: 2, cutoffTime: "14:00", docsCutoffTime: "12:00" });
    const refused = repo.setDetailsRecorded(s.id, companyId, { containerCount: 2, cutoffDate: "2026-12-05" }, EVA, judge, { ...shown, containerCount: 2, cutoffTime: "09:00" });
    await expect(refused).rejects.toBeInstanceOf(SailingChangedMeanwhile);
  });

  it("writes the details and their record of changes together", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId, { departureDate: "2026-12-10" });
    const row = await repo.setDetailsRecorded(s.id, companyId, { containerCount: 2, cutoffDate: "2026-12-05" }, EVA, twoContainers);
    // A departure date left out stays as it was.
    expect(row).toMatchObject({ containerCount: 2, cutoffDate: "2026-12-05", departureDate: "2026-12-10" });
    expect((await recordOf(s.id, companyId)).map((c) => [c.containerNo, c.kind, c.oldAmount, c.newAmount, c.changedById, c.changedByName])).toEqual([
      [0, "containers", "1.00", "2.00", EVA.id, "Eva Malá"],
    ]);
  });

  it("writes the sailing's own facts: a week becomes the vessel, a wrong port is put right", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId);
    const facts = { vessel: "MSC Anna", voyage: "445W", pol: "Ningbo (CNNGB)", pod: "Hamburg (DEHAM)", hub: "Praha (CZPRG)", containerType: "20' DC" };
    const row = await repo.setDetailsRecorded(s.id, companyId, { containerCount: 1, cutoffDate: null }, EVA, () => ({
      facts,
      changes: [{ kind: "vessel", oldAmount: null, newAmount: null, oldNote: "WEEK 51", newNote: "MSC Anna" }],
    }));
    expect(row).toMatchObject(facts);
    expect((await recordOf(s.id, companyId)).map((c) => [c.containerNo, c.kind, c.oldNote, c.newNote])).toEqual([[0, "vessel", "WEEK 51", "MSC Anna"]]);
  });

  it("writes nothing, details nor record, when the change is refused", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId);
    const refuse = () => {
      throw new Error("refused");
    };
    await expect(repo.setDetailsRecorded(s.id, companyId, { containerCount: 3, cutoffDate: null, departureDate: "2026-12-10" }, EVA, refuse)).rejects.toThrow("refused");
    expect(await sailingRow(s.id)).toMatchObject({ containerCount: 1, departureDate: null });
    expect(await recordOf(s.id, companyId)).toEqual([]);
  });

  it("judges the change with the costs as they are once the sailing is locked: a cost saved meanwhile is seen", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId);
    let seen: number[] | null = null;
    const judge = (now: CoLoadingSailingRecord, costed: number[]) => {
      seen = costed;
      return { facts: factsOf(now), changes: [] };
    };
    // A save of the box costs holds the sailing's lock while it writes container 1's cost.
    let edit: Promise<unknown> | null = null;
    await db.transaction(async (tx) => {
      await tx.select({ id: sailings.id }).from(sailings).where(eq(sailings.id, s.id)).for("update");
      edit = repo.setDetailsRecorded(s.id, companyId, { containerCount: 1, cutoffDate: "2026-12-01" }, EVA, judge);
      await pause(300);
      // Edit sailing waits for the lock: it has judged nothing yet.
      expect(seen).toBeNull();
      await tx.insert(costs).values({ companyId, sailingId: s.id, containerNo: 1, kind: "ocean", amount: "1000.00", currency: "EUR", updatedById: JANA.id, updatedByName: JANA.name });
    });
    await edit;
    expect(seen).toEqual([1]);
  });

  it("is not found for another company's sailing, and changes nothing of it", async () => {
    const [companyId, other] = [randomUUID(), randomUUID()];
    const s = await newSailing(companyId);
    expect(await repo.setDetailsRecorded(s.id, other, { containerCount: 2, cutoffDate: null }, EVA, twoContainers)).toBeNull();
    expect((await sailingRow(s.id)).containerCount).toBe(1);
    expect(await recordOf(s.id, other)).toEqual([]);
  });
});

describe("a sailing's stage (Council Outlay 14, C3)", () => {
  it("is set and recorded together, judged on the stage it has under its lock; a judge giving no change writes nothing", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId);
    let seen: string | null = null;
    const row = await repo.setStageRecorded(s.id, companyId, "departed", EVA, (now) => {
      seen = now;
      return { kind: "stage", oldAmount: null, newAmount: null, oldNote: "Open", newNote: "Departed" };
    });
    expect(seen).toBe("open");
    expect(row).toMatchObject({ stage: "departed" });
    expect((await recordOf(s.id, companyId)).map((c) => [c.containerNo, c.kind, c.oldNote, c.newNote, c.changedByName])).toEqual([[0, "stage", "Open", "Departed", "Eva Malá"]]);
    expect(await repo.setStageRecorded(s.id, companyId, "departed", EVA, () => null)).toMatchObject({ stage: "departed" });
    expect(await recordOf(s.id, companyId)).toHaveLength(1);
  });

  it("is not found for another company's sailing, and writes nothing of it", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId);
    expect(await repo.setStageRecorded(s.id, randomUUID(), "closed", EVA, () => ({ kind: "stage", oldAmount: null, newAmount: null, oldNote: "Open", newNote: "Closed for cargo" }))).toBeNull();
    expect((await sailingRow(s.id)).stage).toBe("open");
  });
});

describe("cargo changed since linked, and the \"told that it is over\" mark (Council Outlay 14, C4)", () => {
  it("remembers a shipment's figures on its live link here only, and only where none is remembered yet", async () => {
    const companyId = randomUUID();
    const [x, y] = [await newSailing(companyId), await newSailing(companyId)];
    const [s1, s2] = [randomUUID(), randomUUID()];
    await repo.link(x.id, [s1], companyId, JANA, open);
    await repo.link(y.id, [s2], companyId, JANA, open);
    await repo.rememberLinked(x.id, companyId, [
      { shipmentId: s1, weightKg: 1200, volumeCbm: 2.5 },
      // Not on x: nothing is written for it.
      { shipmentId: s2, weightKg: 9999, volumeCbm: 99 },
    ]);
    // A later call does not write over the figures of the day of linking.
    await repo.rememberLinked(x.id, companyId, [{ shipmentId: s1, weightKg: 5000, volumeCbm: 9 }]);
    // Another company remembers nothing on this one's links.
    await repo.rememberLinked(y.id, randomUUID(), [{ shipmentId: s2, weightKg: 1, volumeCbm: 1 }]);
    const byShipment = new Map((await linksOf(companyId)).map((l) => [l.shipmentId, [l.linkedWeightKg, l.linkedVolumeCbm]]));
    expect(byShipment.get(s1)).toEqual(["1200.0", "2.500"]);
    expect(byShipment.get(s2)).toEqual([null, null]);
  });

  it("is claimed once: a second claim while it is set finds it set, and it can be claimed again once cleared", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId);
    const both = await Promise.all([repo.claimOverNotice(s.id, companyId), repo.claimOverNotice(s.id, companyId)]);
    expect(both.sort()).toEqual([false, true]);
    expect((await sailingRow(s.id)).overNotified).toBe(true);
    await repo.setOverNotified(s.id, companyId, false);
    expect(await repo.claimOverNotice(s.id, randomUUID())).toBe(false);
    expect(await repo.claimOverNotice(s.id, companyId)).toBe(true);
  });
});

describe("removing a sailing, and the sailings still to come (Council Outlay 14)", () => {
  it("removes an empty sailing, tells the judge what it holds, and removes nothing when the judge refuses", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId);
    let seen: [number, number[]] | null = null;
    const refuse = (linked: number, costed: number[]) => {
      seen = [linked, costed];
      throw new Error("refused");
    };
    await expect(repo.removeJudged(s.id, companyId, NOBODY, refuse)).rejects.toThrow("refused");
    expect(seen).toEqual([0, []]);
    expect((await sailingRow(s.id)).deletedAt).toBeNull();
    // Another company removes nothing of this one's.
    expect(await repo.removeJudged(s.id, randomUUID(), NOBODY, () => undefined)).toBe(false);
    expect(await repo.removeJudged(s.id, companyId, NOBODY, () => undefined)).toBe(true);
    expect((await sailingRow(s.id)).deletedAt).not.toBeNull();
    expect(await repo.get(s.id, companyId)).toBeNull();
    // Gone once: a second removal finds nothing.
    expect(await repo.removeJudged(s.id, companyId, NOBODY, () => undefined)).toBe(false);
  });

  it("tells the judge how many of the linked shipments are cancelled", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId);
    const [going, cancelled] = [await newShipment(companyId), await newShipment(companyId, { status: "Cancelled Shipment" })];
    await repo.link(s.id, [going.id, cancelled.id], companyId, JANA, open);
    let seen: number[] = [];
    await expect(
      repo.removeJudged(s.id, companyId, NOBODY, (linked, _costed, _mcz, cancelledShipments) => {
        seen = [linked, cancelledShipments];
        throw new Error("refused");
      }),
    ).rejects.toThrow("refused");
    expect(seen).toEqual([2, 1]);
  });

  it("tells the judge of the sailing's live Master Job by its number, and of none once that one is deleted", async () => {
    const companyId = randomUUID();
    const [masterJob] = await db.insert(masterJobTable).values({ companyId, mczNumber: "MCZLCL00000021" }).returning();
    const s = await newSailing(companyId, { masterJobId: masterJob!.id });
    const seen: (string | null)[] = [];
    const refuse = (_linked: number, _costed: number[], mcz: string | null) => {
      seen.push(mcz);
      throw new Error("refused");
    };
    await expect(repo.removeJudged(s.id, companyId, NOBODY, refuse)).rejects.toThrow("refused");
    await db.update(masterJobTable).set({ deletedAt: new Date() }).where(eq(masterJobTable.id, masterJob!.id));
    await expect(repo.removeJudged(s.id, companyId, NOBODY, refuse)).rejects.toThrow("refused");
    expect(seen).toEqual(["MCZLCL00000021", null]);
  });

  it("lists a service's sailings still to come, the soonest first and the undated last, and names the sailing a shipment is on", async () => {
    const companyId = randomUUID();
    const serviceId = randomUUID();
    const past = await newSailing(companyId, { serviceId, vessel: "WEEK 40", departureDate: "2026-10-01" });
    const later = await newSailing(companyId, { serviceId, vessel: "WEEK 52", departureDate: "2026-12-24" });
    const sooner = await newSailing(companyId, { serviceId, vessel: "WEEK 51", departureDate: "2026-12-17" });
    const undated = await newSailing(companyId, { serviceId, vessel: "WEEK 53" });
    await newSailing(companyId, { vessel: "WEEK 51" });
    expect((await repo.comingOfServices([serviceId], companyId, "2026-11-24")).map((r) => r.vessel)).toEqual(["WEEK 51", "WEEK 52", "WEEK 53"]);
    // The day of departure still counts as to come.
    expect((await repo.comingOfServices([serviceId], companyId, "2026-12-24")).map((r) => r.id)).toEqual([later.id, undated.id]);
    expect(await repo.comingOfServices([], companyId, "2026-11-24")).toEqual([]);
    const shipment = randomUUID();
    expect(await repo.sailingOfShipment(shipment, companyId)).toBeNull();
    await repo.link(sooner.id, [shipment], companyId, JANA, open);
    expect((await repo.sailingOfShipment(shipment, companyId))?.id).toBe(sooner.id);
    expect((await repo.sailingsOf([shipment], companyId))[0]).toMatchObject({ sailingId: sooner.id, serviceId, vessel: "WEEK 51" });
    expect(past.id).not.toBe(sooner.id);
  });
});

describe("the sailings the main search looks through", () => {
  it("are every live one of the services asked, the newest first, however many there are", async () => {
    const [companyId, serviceId] = [randomUUID(), randomUUID()];
    const old = await newSailing(companyId, { serviceId, vessel: "OLDEST", createdAt: new Date("2020-01-01T10:00:00Z") });
    await db.insert(sailings).values(Array.from({ length: 2001 }, (_, i) => ({ companyId, serviceId, vessel: `V${i}`, voyage: "", pol: "", pod: "", hub: "", containerType: "40' HC" })));
    // Another service's, a removed one and another company's are none of them.
    await newSailing(companyId);
    await newSailing(companyId, { serviceId, deletedAt: new Date() });
    await newSailing(randomUUID(), { serviceId });
    const found = await repo.listOfServices([serviceId], companyId);
    expect(found).toHaveLength(2002);
    expect(found.at(-1)).toEqual({ id: old.id, serviceId, vessel: "OLDEST", voyage: "", pol: old.pol, pod: old.pod, hub: old.hub, cutoffDate: old.cutoffDate, departureDate: old.departureDate });
    expect(await repo.listOfServices([], companyId)).toEqual([]);
  });
});

describe("the shipments waiting for a box (Council Outlay 14, A6)", () => {
  it("counts the live shipments on no sailing by Service Name - trimmed of tabs and no-break spaces too, as a service's page reads it - mode and load type", async () => {
    const companyId = randomUUID();
    const kind = { freightMode: "Sea Freight", loadType: "Consolidation" };
    await newShipment(companyId, { serviceName: "ISHA", ...kind });
    await newShipment(companyId, { serviceName: "\tisha ", ...kind });
    await newShipment(companyId, { serviceName: " Isha ", freightMode: "Sea Freight", loadType: "Full Load" });
    // On a sailing, cancelled, deleted, with no Service Name, or another company's: none of them waits.
    const linked = await newShipment(companyId, { serviceName: "ISHA", ...kind });
    await repo.link((await newSailing(companyId)).id, [linked.id], companyId, JANA, open);
    await newShipment(companyId, { serviceName: "ISHA", status: "Cancelled Shipment", ...kind });
    await newShipment(companyId, { serviceName: "ISHA", deletedAt: new Date(), ...kind });
    await newShipment(companyId, { serviceName: " \t ", ...kind });
    await newShipment(randomUUID(), { serviceName: "ISHA", ...kind });
    const waiting = await repo.waitingByKind(companyId);
    expect(waiting.map((w) => [w.serviceName, w.loadType, Number(w.shipments)]).sort()).toEqual([
      ["isha", "Consolidation", 2],
      ["isha", "Full Load", 1],
    ]);
  });

  it("lists the newest of the kind the box takes, however many newer ones of another kind wait", async () => {
    const companyId = randomUUID();
    const takes = await newShipment(companyId, { serviceName: "ISHA", freightMode: " sea freight ", loadType: "Consolidation", createdAt: new Date("2026-11-01T10:00:00Z") });
    const untyped = await newShipment(companyId, { serviceName: "ISHA", tradeDirection: "", createdAt: new Date("2026-11-02T10:00:00Z") });
    await newShipment(companyId, { serviceName: "ISHA", freightMode: "Sea Freight", loadType: "Full Load" });
    await newShipment(companyId, { serviceName: "ISHA", freightMode: "Air Freight" });
    await newShipment(companyId, { serviceName: "ISHA", freightMode: "Sea Freight", loadType: "Consolidation", tradeDirection: "Export" });
    const page = await shipmentRepository.listFiltered(companyId, { serviceName: "ISHA", sailing: "waiting", boxMode: "sea_lcl", boxDirection: "import", limit: 2, offset: 0, sortDirection: "desc" });
    expect(page.data.map((r) => r.id).sort()).toEqual([takes.id, untyped.id].sort());
    expect(page.total).toBe(2);
  });

  it("holds only live work (Owl Council 2, L3): not a shipment that has departed, nor one made before the day the company's waiting lists count from", async () => {
    const companyId = randomUUID();
    const kind = { serviceName: "ISHA", freightMode: "Sea Freight", loadType: "Consolidation" };
    const waits = await newShipment(companyId, kind);
    const departed = await newShipment(companyId, { ...kind, actualDeparture: "2026-11-01" });
    const old = await newShipment(companyId, { ...kind, createdAt: new Date("2026-09-30T10:00:00Z") });
    // Cancelled: neither waiting nor offered to link (CO31-1364).
    await newShipment(companyId, { ...kind, status: "Cancelled Shipment" });
    const count = async () => (await repo.waitingByKind(companyId)).reduce((n, w) => n + Number(w.shipments), 0);
    const listed = async (sailing: string) => (await shipmentRepository.listFiltered(companyId, { sailing, limit: 50, offset: 0, sortDirection: "desc" })).data.map((r) => r.id).sort();
    // No day set: everything not yet departed waits, an old job too.
    expect(await count()).toBe(2);
    expect(await listed("waiting")).toEqual([waits.id, old.id].sort());
    // "none" still offers those three to link by hand.
    expect(await listed("none")).toEqual([waits.id, departed.id, old.id].sort());
    await coLoadingSettingRepository.saveWaitingFrom(companyId, "2026-10-01", JANA, 85);
    expect(await count()).toBe(1);
    expect(await listed("waiting")).toEqual([waits.id]);
    // One made before the day that was on a sailing and was taken off it waits again; on the sailing it does not (CO31-0285).
    const rolled = await newShipment(companyId, { ...kind, createdAt: new Date("2026-09-30T10:00:00Z") });
    const sailing = await newSailing(companyId);
    await repo.link(sailing.id, [rolled.id], companyId, JANA, open);
    expect(await count()).toBe(1);
    await repo.unlink(sailing.id, rolled.id, companyId, JANA);
    expect(await count()).toBe(2);
    expect(await listed("waiting")).toEqual([waits.id, rolled.id].sort());
    await db.update(shipmentTable).set({ deletedAt: new Date() }).where(eq(shipmentTable.id, rolled.id));
    // Another company's day does not reach this one's shipments.
    await coLoadingSettingRepository.saveWaitingFrom(randomUUID(), "2030-01-01", JANA, 85);
    expect(await count()).toBe(1);
    await coLoadingSettingRepository.saveWaitingFrom(companyId, null, JANA, 85);
    expect(await count()).toBe(2);
  });
});

describe("a sailing's Master Job (Council Outlay 14, C2)", () => {
  it("is set and recorded together under the sailing's lock, and found as the one live sailing of that Master Job", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId);
    const masterJob = { id: randomUUID(), mczNumber: "MCZLCL00000012" };
    expect(await repo.setMasterJobJudged(s.id, companyId, EVA, async () => undefined, async () => masterJob)).toEqual(masterJob);
    expect((await sailingRow(s.id)).masterJobId).toBe(masterJob.id);
    expect((await repo.sailingOfMasterJob(masterJob.id, companyId))?.id).toBe(s.id);
    expect(await repo.sailingOfMasterJob(masterJob.id, randomUUID())).toBeNull();
    expect((await recordOf(s.id, companyId)).map((c) => [c.kind, c.oldNote, c.newNote, c.changedByName])).toEqual([["master_job", "", "MCZLCL00000012", "Eva Malá"]]);
    // Not when it has another one than the caller read (MJ31, fault 68).
    expect(await repo.clearMasterJob(s.id, companyId, "MCZLCL00000012", JANA, randomUUID())).toBe(false);
    expect((await sailingRow(s.id)).masterJobId).toBe(masterJob.id);
    expect(await repo.clearMasterJob(s.id, companyId, "MCZLCL00000012", JANA, masterJob.id)).toBe(true);
    expect((await sailingRow(s.id)).masterJobId).toBeNull();
    expect(await repo.sailingOfMasterJob(masterJob.id, companyId)).toBeNull();
  });

  it("makes nothing and writes nothing when the judge refuses under the lock, and is not found for another company's sailing", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId, { masterJobId: randomUUID() });
    let made = 0;
    const make = async () => {
      made += 1;
      return { id: randomUUID(), mczNumber: "MCZLCL1" };
    };
    await expect(
      repo.setMasterJobJudged(s.id, companyId, EVA, async (now) => {
        if (now.masterJobId) throw new Error("has one");
      }, make),
    ).rejects.toThrow("has one");
    expect(await repo.setMasterJobJudged(s.id, randomUUID(), EVA, async () => undefined, make)).toBeNull();
    expect(made).toBe(0);
    expect(await recordOf(s.id, companyId)).toEqual([]);
  });

  it("keeps a Master Job made there only with the sailing's own write: one that fails after it leaves neither", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId);
    const jobsOf = () => db.select().from(masterJobTable).where(eq(masterJobTable.companyId, companyId));
    await expect(
      repo.setMasterJobJudged(s.id, companyId, EVA, async () => undefined, async (tx) => {
        await masterJobRepository.createWithMczNumber(companyId, "", {}, tx);
        throw new Error("lost after it was made");
      }),
    ).rejects.toThrow("lost after it was made");
    expect(await jobsOf()).toEqual([]);
    expect((await sailingRow(s.id)).masterJobId).toBeNull();
    const made = await repo.setMasterJobJudged(s.id, companyId, EVA, async () => undefined, (tx) => masterJobRepository.createWithMczNumber(companyId, "", {}, tx));
    expect((await jobsOf()).map((j) => j.id)).toEqual([made!.id]);
    expect((await sailingRow(s.id)).masterJobId).toBe(made!.id);
    expect((await recordOf(s.id, companyId)).map((c) => c.newNote)).toEqual([made!.mczNumber]);
  });

  it("of two creates at one moment, lets the second judge see the first one's Master Job", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId);
    const judge = async (now: CoLoadingSailingRecord) => {
      if (now.masterJobId) throw new Error("has one");
    };
    const make = async () => {
      await pause(200);
      return { id: randomUUID(), mczNumber: "MCZLCL2" };
    };
    const both = await Promise.allSettled([repo.setMasterJobJudged(s.id, companyId, EVA, judge, make), repo.setMasterJobJudged(s.id, companyId, JANA, judge, make)]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await recordOf(s.id, companyId)).toHaveLength(1);
  });

  it("belongs to one live sailing: the database refuses it on a second, and frees it once that sailing is removed", async () => {
    const companyId = randomUUID();
    const [s1, s2] = [await newSailing(companyId), await newSailing(companyId)];
    const masterJob = { id: randomUUID(), mczNumber: "MCZLCL00000013" };
    await repo.setMasterJobJudged(s1.id, companyId, EVA, async () => undefined, async () => masterJob);
    const refused = await repo.setMasterJobJudged(s2.id, companyId, EVA, async () => undefined, async () => masterJob).catch((err: unknown) => err);
    expect(isUniqueViolation(refused)).toBe(true);
    expect(constraintOf(refused)).toBe("co_loading_sailing_one_master_job");
    expect((await sailingRow(s2.id)).masterJobId).toBeNull();
    expect(await recordOf(s2.id, companyId)).toEqual([]);
    // The same Master Job id in another company is another company's.
    const other = randomUUID();
    const s3 = await newSailing(other);
    expect(await repo.setMasterJobJudged(s3.id, other, EVA, async () => undefined, async () => masterJob)).toEqual(masterJob);
    await repo.removeJudged(s1.id, companyId, NOBODY, () => undefined);
    expect(await repo.setMasterJobJudged(s2.id, companyId, EVA, async () => undefined, async () => masterJob)).toEqual(masterJob);
  });
});

describe("moving or removing several shipments in one turn (Council Outlay 14, A9)", () => {
  it("moves all of them or none, and takes all of them off or none", async () => {
    const companyId = randomUUID();
    const [x, y] = [await newSailing(companyId), await newSailing(companyId)];
    const [s1, s2, s3] = [randomUUID(), randomUUID(), randomUUID()];
    await repo.link(x.id, [s1, s2], companyId, JANA, open);
    // s3 is not on x: neither s1 nor s3 moves.
    expect(await repo.moveMany(x.id, y.id, [s1, s3], companyId, EVA, "Box full", open)).toBe("not_on_it");
    expect((await live(companyId)).sort()).toEqual([[x.id, s1], [x.id, s2]].sort());
    expect(await repo.moveMany(x.id, y.id, [s1, s2], companyId, EVA, "Box full", open)).toBe("moved");
    expect((await live(companyId)).sort()).toEqual([[y.id, s1], [y.id, s2]].sort());
    const left = (await linksOf(companyId)).filter((l) => l.sailingId === x.id);
    expect(left.every((l) => l.removedReason === "moved" && l.movedToSailingId === y.id && l.removedNote === "Box full" && l.removedByName === "Eva Malá")).toBe(true);
    expect(await repo.unlinkMany(y.id, [s1, s3], companyId, JANA)).toBe(false);
    expect((await live(companyId)).length).toBe(2);
    expect(await repo.unlinkMany(y.id, [s1, s2], companyId, JANA)).toBe(true);
    expect(await live(companyId)).toEqual([]);
  });
});

describe("what really sailed: the marks, the reason of a removal and Edit sailing over a colleague's change (Owl Council 2, step 3; migration 0111)", () => {
  const CANCELLED = "Cancelled Shipment";
  const stageNote = { kind: "stage", oldAmount: null, newAmount: null, oldNote: "Closed for cargo", newNote: "Departed" };
  const stateOf = async (companyId: string) => new Map((await linksOf(companyId)).filter((l) => l.deletedAt === null).map((l) => [l.shipmentId, [l.loadState, l.loadStateByName]]));

  it("starts a link as Booked, and marks several all or none with who marked them, recorded in the sailing's changes", async () => {
    const companyId = randomUUID();
    const [x, y] = [await newSailing(companyId), await newSailing(companyId)];
    const [s1, s2, s3] = [randomUUID(), randomUUID(), randomUUID()];
    await repo.link(x.id, [s1, s2], companyId, JANA, open);
    await repo.link(y.id, [s3], companyId, JANA, open);
    expect([...(await stateOf(companyId)).values()]).toEqual([["booked", ""], ["booked", ""], ["booked", ""]]);
    // s3 is on another sailing: neither is marked.
    expect(await repo.setLoadStates(x.id, [s1, s3], companyId, "loaded", EVA)).toBe(false);
    expect((await stateOf(companyId)).get(s1)).toEqual(["booked", ""]);
    expect(await repo.setLoadStates(x.id, [s1, s2], companyId, "short_shipped", EVA)).toBe(true);
    expect((await stateOf(companyId)).get(s2)).toEqual(["short_shipped", "Eva Malá"]);
    expect((await stateOf(companyId)).get(s3)).toEqual(["booked", ""]);
    expect((await recordOf(x.id, companyId)).map((c) => [c.kind, c.newNote, Number(c.newAmount), c.changedByName])).toEqual([["load_state", "short_shipped", 2, "Eva Malá"]]);
    // The same mark again: who set it and when stay, and nothing is recorded. Beside one not marked yet, only that one is.
    const markedAt = async () => (await linksOf(companyId)).find((l) => l.shipmentId === s1)!.loadStateAt;
    const at = await markedAt();
    expect(await repo.setLoadStates(x.id, [s1, s2], companyId, "short_shipped", JANA)).toBe(true);
    expect((await stateOf(companyId)).get(s1)).toEqual(["short_shipped", "Eva Malá"]);
    expect(await markedAt()).toEqual(at);
    expect(await recordOf(x.id, companyId)).toHaveLength(1);
    const s4 = randomUUID();
    await repo.link(x.id, [s4], companyId, JANA, open);
    expect(await repo.setLoadStates(x.id, [s1, s4], companyId, "short_shipped", JANA)).toBe(true);
    expect((await stateOf(companyId)).get(s1)).toEqual(["short_shipped", "Eva Malá"]);
    expect((await stateOf(companyId)).get(s4)?.[0]).toBe("short_shipped");
    expect((await recordOf(x.id, companyId)).map((c) => Number(c.newAmount)).sort()).toEqual([1, 2]);
    // Another company's sailing, and a mark that is none (the table refuses it).
    expect(await repo.setLoadStates(x.id, [s1], randomUUID(), "loaded", EVA)).toBe(false);
    await expect(repo.setLoadStates(x.id, [s1], companyId, "sunk", EVA)).rejects.toThrow();
  });

  it("shows the judge of a stage how many counted shipments are not marked, and marks them Loaded with the stage when asked", async () => {
    const companyId = randomUUID();
    const x = await newSailing(companyId, { stage: "closed" });
    const [a, b, c, gone] = [await newShipment(companyId), await newShipment(companyId), await newShipment(companyId, { status: CANCELLED }), await newShipment(companyId)];
    await repo.link(x.id, [a.id, b.id, c.id, gone.id], companyId, JANA, open);
    await repo.setLoadStates(x.id, [a.id], companyId, "short_shipped", JANA);
    await repo.unlinkMany(x.id, [gone.id], companyId, JANA);
    let seen = -1;
    // The judge refuses: nothing is marked, the stage stays.
    await expect(
      repo.setStageRecorded(x.id, companyId, "departed", EVA, (_now, unmarked) => {
        seen = unmarked;
        throw new Error("refused");
      }, { cancelledStatus: CANCELLED, markLoaded: () => true }),
    ).rejects.toThrow("refused");
    // b only: a is marked, c is cancelled, the fourth was taken off.
    expect(seen).toBe(1);
    expect((await sailingRow(x.id)).stage).toBe("closed");
    expect((await stateOf(companyId)).get(b.id)).toEqual(["booked", ""]);
    const row = await repo.setStageRecorded(x.id, companyId, "departed", EVA, () => stageNote, { cancelledStatus: CANCELLED, markLoaded: () => true });
    expect(row).toMatchObject({ stage: "departed" });
    const marks = await stateOf(companyId);
    expect(marks.get(b.id)).toEqual(["loaded", "Eva Malá"]);
    // What a person marked stays, and a cancelled one keeps its mark.
    expect(marks.get(a.id)).toEqual(["short_shipped", "Jana Nová"]);
    expect(marks.get(c.id)).toEqual(["booked", ""]);
    expect((await recordOf(x.id, companyId)).map((r) => [r.kind, r.newNote, r.changedByName])).toEqual([["load_state", "short_shipped", "Jana Nová"], ["load_state", "loaded", "Eva Malá"], ["stage", "Departed", "Eva Malá"]]);
  });

  it("marks nothing with a stage that does not ask for it", async () => {
    const companyId = randomUUID();
    const x = await newSailing(companyId);
    const a = await newShipment(companyId);
    await repo.link(x.id, [a.id], companyId, JANA, open);
    await repo.setStageRecorded(x.id, companyId, "departed", EVA, () => stageNote, { cancelledStatus: CANCELLED, markLoaded: () => false });
    expect((await stateOf(companyId)).get(a.id)).toEqual(["booked", ""]);
  });

  it("takes shipments off with the reason its judge gives, judged on the sailing under its lock, and nothing when it refuses", async () => {
    const companyId = randomUUID();
    const x = await newSailing(companyId, { stage: "departed" });
    const [s1, s2] = [(await newShipment(companyId)).id, (await newShipment(companyId)).id];
    await repo.link(x.id, [s1, s2], companyId, JANA, () => "late");
    let seen: string | null = null;
    await expect(
      repo.unlinkMany(x.id, [s1, s2], companyId, EVA, (now) => {
        seen = now.stage;
        throw new Error("say why");
      }),
    ).rejects.toThrow("say why");
    expect(seen).toBe("departed");
    expect((await live(companyId)).length).toBe(2);
    expect(await repo.unlink(x.id, s1, companyId, EVA, () => "Short-shipped")).toBe(true);
    expect((await linksOf(companyId)).find((l) => l.shipmentId === s1)).toMatchObject({ removedReason: "removed", removedNote: "Short-shipped", removedByName: "Eva Malá" });
    expect((await repo.removedFrom(x.id, companyId)).map((r) => [r.shipmentId, r.reason, r.note])).toEqual([[s1, "removed", "Short-shipped"]]);
    // A sailing that is gone: nothing is taken off through a judge.
    expect(await repo.unlinkMany(randomUUID(), [s2], companyId, EVA, () => "")).toBe(false);
  });

  it("refuses Edit sailing saved from a form that shows the sailing as it no longer is, naming who changed it last", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId, { cutoffDate: "2026-12-01" });
    const shown = { vessel: s.vessel, voyage: s.voyage, pol: s.pol, pod: s.pod, hub: s.hub, containerType: s.containerType, containerCount: 1, cutoffDate: "2026-12-01", departureDate: null };
    const save = (cutoffDate: string, by: typeof EVA, expected: typeof shown | null) =>
      repo.setDetailsRecorded(s.id, companyId, { containerCount: 1, cutoffDate }, by, (now) => ({ changes: [{ kind: "cutoff", oldAmount: null, newAmount: null, oldNote: now.cutoffDate ?? "", newNote: cutoffDate }], facts: { vessel: now.vessel, voyage: now.voyage, pol: now.pol, pod: now.pod, hub: now.hub, containerType: now.containerType } }), expected);
    // Eva moves the cut-off from the form as it is.
    expect(await save("2026-12-05", EVA, shown)).toMatchObject({ cutoffDate: "2026-12-05" });
    // Jana's form still shows 1 December: her save is refused, the cut-off stays Eva's.
    const refused = await save("2026-12-02", JANA, shown).catch((err: unknown) => err);
    expect(refused).toBeInstanceOf(SailingChangedMeanwhile);
    expect((refused as SailingChangedMeanwhile).by).toBe("Eva Malá");
    expect((await sailingRow(s.id)).cutoffDate).toBe("2026-12-05");
    // From the form read again it goes through; a save that sends no "as shown" is not checked.
    expect(await save("2026-12-02", JANA, { ...shown, cutoffDate: "2026-12-05" })).toMatchObject({ cutoffDate: "2026-12-02" });
    expect(await save("2026-12-03", JANA, null)).toMatchObject({ cutoffDate: "2026-12-03" });
  });

  it("remembers whether a shipment was dangerous goods when linked, and gives the telling of one that turned dangerous once", async () => {
    const companyId = randomUUID();
    const x = await newSailing(companyId);
    const [plain, dg, old] = [randomUUID(), randomUUID(), randomUUID()];
    await repo.link(x.id, [plain, dg, old], companyId, JANA, open);
    await repo.rememberLinked(x.id, companyId, [
      { shipmentId: plain, weightKg: 100, volumeCbm: 1, dangerous: false },
      { shipmentId: dg, weightKg: 100, volumeCbm: 1, dangerous: true },
      // A link from before this was remembered: only its figures.
      { shipmentId: old, weightKg: 100, volumeCbm: 1 },
    ]);
    const atLink = new Map((await linksOf(companyId)).map((l) => [l.shipmentId, l.dangerousAtLink]));
    expect([atLink.get(plain), atLink.get(dg), atLink.get(old)]).toEqual([false, true, null]);
    expect(await repo.claimDangerousNotice(x.id, dg, companyId)).toBe(false);
    expect(await repo.claimDangerousNotice(x.id, old, companyId)).toBe(false);
    expect(await repo.claimDangerousNotice(x.id, plain, randomUUID())).toBe(false);
    expect(await repo.claimDangerousNotice(x.id, plain, companyId)).toBe(true);
    expect(await repo.claimDangerousNotice(x.id, plain, companyId)).toBe(false);
    expect(await repo.dangerousToldAt(x.id, plain, companyId)).toBeInstanceOf(Date);
    expect(await repo.dangerousToldAt(x.id, plain, randomUUID())).toBeNull();
    // The line could not be written: the claim is given back for the next change.
    await repo.unclaimDangerousNotice(x.id, plain, companyId);
    expect(await repo.dangerousToldAt(x.id, plain, companyId)).toBeNull();
    expect(await repo.claimDangerousNotice(x.id, plain, companyId)).toBe(true);
  });

  it("writes a chat line that is not said yet once, of two at one moment too (CO31-3177)", async () => {
    const companyId = randomUUID();
    const shipment = await newShipment(companyId);
    const since = new Date(Date.now() - 5_000);
    const say = (company: string) => shipmentCommentRepository.createUnless(company, { shipmentId: shipment.id, authorId: JANA.id, message: "dangerous goods", mentionedUserIds: [] }, since, (messages) => messages.includes("dangerous goods"));
    expect((await Promise.all([say(companyId), say(companyId)])).sort()).toEqual([false, true]);
    expect(await say(companyId)).toBe(false);
    expect((await shipmentCommentRepository.listByShipmentId(shipment.id, companyId)).map((c) => c.message)).toEqual(["dangerous goods"]);
  });

  it("reads the mark and the day-of-linking dangerous goods with the box's shipments, and the mark with the customers to tell", async () => {
    const companyId = randomUUID();
    const x = await newSailing(companyId);
    const a = await newShipment(companyId);
    await repo.link(x.id, [a.id], companyId, JANA, open);
    await repo.rememberLinked(x.id, companyId, [{ shipmentId: a.id, weightKg: 100, volumeCbm: 1, dangerous: false }]);
    await repo.setLoadStates(x.id, [a.id], companyId, "loaded", EVA);
    expect(await repo.boxShipments(x.id, companyId)).toEqual([expect.objectContaining({ id: a.id, loadState: "loaded", dangerousAtLink: false })]);
  });

  it("reads each shipment's own live container rows with the box's shipments, for cargo written only there (CO31-1525)", async () => {
    const companyId = randomUUID();
    const x = await newSailing(companyId);
    const [a, b] = [await newShipment(companyId), await newShipment(companyId)];
    await repo.link(x.id, [a.id, b.id], companyId, JANA, open);
    const row = { companyId, shipmentId: a.id, containerNumber: "MSCU1234567" };
    await db.insert(containerTable).values([
      { ...row, packages: "4", grossWeight: "1200", volume: "3.5" },
      { ...row, packages: "9", grossWeight: "9000", volume: "9", deletedAt: new Date() },
      { ...row, companyId: randomUUID(), packages: "7", grossWeight: "7000", volume: "7" },
    ]);
    const read = new Map((await repo.boxShipments(x.id, companyId)).map((s) => [s.id, s.containers]));
    expect(read.get(a.id)).toEqual([{ packages: "4", grossWeight: "1200", volume: "3.5" }]);
    expect(read.get(b.id)).toEqual([]);
  });
});

describe("the board's reads (Owl Council 2, S2, L6)", () => {
  it("finds the sailings on the water: Departed or Arrived, not Devanned, the last to leave first, the company's own only", async () => {
    const [companyId, serviceId] = [randomUUID(), randomUUID()];
    const open = await newSailing(companyId, { serviceId });
    const early = await newSailing(companyId, { serviceId, stage: "arrived", departureDate: "2026-11-05" });
    const late = await newSailing(companyId, { serviceId, stage: "departed", departureDate: "2026-11-19" });
    await newSailing(companyId, { serviceId, stage: "devanned", departureDate: "2026-10-01" });
    await newSailing(randomUUID(), { serviceId, stage: "departed" });
    expect((await repo.onTheWaterOfServices([serviceId], companyId)).map((r) => r.id)).toEqual([late.id, early.id]);
    expect(await repo.onTheWaterOfServices([], companyId)).toEqual([]);
    expect((await repo.comingOfServices([serviceId], companyId, "2026-11-26", true)).map((r) => r.id)).toEqual([open.id]);
  });

  it("reads the links of several sailings in one go, each with its sailing and its mark, a removed one too", async () => {
    const companyId = randomUUID();
    const [x, y] = [await newSailing(companyId), await newSailing(companyId)];
    const [a, b] = [await newShipment(companyId), await newShipment(companyId)];
    await repo.link(x.id, [a.id, b.id], companyId, JANA, () => "");
    await repo.setLoadStates(x.id, [a.id], companyId, "loaded", JANA);
    await repo.moveMany(x.id, y.id, [b.id], companyId, EVA, "Box full", () => "");
    const links = await coLoadingLogRepository.noticeLinksOf([x.id, y.id], companyId);
    expect(links.map((l) => [l.sailingId === x.id ? "x" : "y", l.shipmentId === a.id ? "a" : "b", l.loadState, l.removedReason]).sort()).toEqual([
      ["x", "a", "loaded", ""],
      ["x", "b", "booked", "moved"],
      ["y", "b", "booked", ""],
    ]);
    expect(await coLoadingLogRepository.noticeLinksOf([x.id], randomUUID())).toEqual([]);
    expect(await coLoadingLogRepository.noticeLinksOf([], companyId)).toEqual([]);
  });

  it("reads every link, however many there are: the reading stopped at 5,000", async () => {
    const companyId = randomUUID();
    const [s, shipment] = [await newSailing(companyId), await newShipment(companyId)];
    // Links taken off again, so one shipment can hold them all.
    const row = { companyId, sailingId: s.id, shipmentId: shipment.id, deletedAt: new Date(), removedReason: "removed" };
    for (let i = 0; i < 6; i++) await db.insert(links).values(Array.from({ length: 900 }, () => ({ ...row })));
    expect(await coLoadingLogRepository.noticeLinksOf([s.id], companyId)).toHaveLength(5400);
  });
});

describe("the reads of the month view, the accrual list and the screening mark (Owl Council 2, M4, F10, C9)", () => {
  it("reads the parties of several sailings' live shipments: the ids picked from the Customer Database and the names as typed", async () => {
    const companyId = randomUUID();
    const [x, y] = [await newSailing(companyId), await newSailing(companyId)];
    const [customerId, shipperId] = [randomUUID(), randomUUID()];
    const a = await newShipment(companyId, { jobNumber: "CZLCLA1", customerId, customer: "Acme s.r.o.", shipperId, shipper: "Ningbo Tools", consignee: "Typed Ltd" });
    const b = await newShipment(companyId, { jobNumber: "CZLCLB1", customer: "Beta" });
    const gone = await newShipment(companyId, { jobNumber: "CZLCLC1" });
    await repo.link(x.id, [a.id, gone.id], companyId, JANA, open);
    await repo.link(y.id, [b.id], companyId, JANA, open);
    await repo.unlink(x.id, gone.id, companyId, JANA);
    const parties = await repo.partiesOf([x.id, y.id], companyId);
    expect(parties.map((p) => [p.sailingId === x.id ? "x" : "y", p.jobNumber, p.customerId, p.customer, p.shipperId, p.shipper, p.consigneeId, p.consignee])).toEqual([
      ["x", "CZLCLA1", customerId, "Acme s.r.o.", shipperId, "Ningbo Tools", null, "Typed Ltd"],
      ["y", "CZLCLB1", null, "Beta", null, "", null, ""],
    ]);
    expect(parties.every((p) => p.loadState === "booked")).toBe(true);
    expect(await repo.partiesOf([x.id], randomUUID())).toEqual([]);
    expect(await repo.partiesOf([], companyId)).toEqual([]);
  });

  it("finds a month's departures of every service, the first and the last day counted, the company's own only", async () => {
    const companyId = randomUUID();
    const first = await newSailing(companyId, { serviceId: randomUUID(), departureDate: "2026-10-01" });
    const last = await newSailing(companyId, { serviceId: randomUUID(), departureDate: "2026-10-31" });
    await newSailing(companyId, { departureDate: "2026-09-30" });
    await newSailing(companyId, { departureDate: "2026-11-01" });
    await newSailing(companyId, { departureDate: null });
    await newSailing(randomUUID(), { departureDate: "2026-10-15" });
    const removed = await newSailing(companyId, { departureDate: "2026-10-15" });
    await db.update(sailings).set({ deletedAt: new Date() }).where(eq(sailings.id, removed.id));
    expect((await repo.departedBetween(companyId, "2026-10-01", "2026-10-31")).map((r) => r.id)).toEqual([first.id, last.id]);
  });
});

describe("Test Council S1: the board's slipped sailings, export boxes on the water, Departed's day, a late link's mark and who changed an edited field", () => {
  it("keeps on the board only the sailings slipped in the last 60 days, the latest first, and counts the older ones (S1-09)", async () => {
    const [companyId, serviceId] = [randomUUID(), randomUUID()];
    const ahead = await newSailing(companyId, { serviceId, departureDate: "2026-12-03" });
    const undated = await newSailing(companyId, { serviceId, departureDate: null });
    const lately = await newSailing(companyId, { serviceId, departureDate: "2026-11-20" });
    const longer = await newSailing(companyId, { serviceId, stage: "closed", departureDate: "2026-10-01" });
    await newSailing(companyId, { serviceId, departureDate: "2026-05-01" });
    await newSailing(companyId, { serviceId, stage: "departed", departureDate: "2026-05-01" });
    const board = await repo.comingOfServices([serviceId], companyId, "2026-11-26", true);
    expect(board.map((r) => r.id)).toEqual([lately.id, longer.id, ahead.id, undated.id]);
    // Without the slipped ones, as the move dialog and a quote read the sailings still to come.
    expect((await repo.comingOfServices([serviceId], companyId, "2026-11-26")).map((r) => r.id)).toEqual([ahead.id, undated.id]);
    expect(await repo.slippedBeforeOfServices([serviceId], companyId, "2026-11-26")).toEqual([{ serviceId, sailings: 1 }]);
    expect(await repo.slippedBeforeOfServices([serviceId], randomUUID(), "2026-11-26")).toEqual([]);
  });

  it("judges one with no departure date by its cut-off: slipped once that has passed, counted after 60 days, still to come elsewhere (CO31-0572)", async () => {
    const [companyId, serviceId] = [randomUUID(), randomUUID()];
    const late = await newSailing(companyId, { serviceId, cutoffDate: "2026-11-20" });
    const today = await newSailing(companyId, { serviceId, cutoffDate: "2026-11-26" });
    const old = await newSailing(companyId, { serviceId, cutoffDate: "2026-05-01" });
    // A departure date still to come wins over a cut-off that has passed.
    const dated = await newSailing(companyId, { serviceId, cutoffDate: "2026-05-01", departureDate: "2026-12-03" });
    expect((await repo.comingOfServices([serviceId], companyId, "2026-11-26", true)).map((r) => r.id)).toEqual([late.id, dated.id, today.id]);
    expect(await repo.slippedBeforeOfServices([serviceId], companyId, "2026-11-26")).toEqual([{ serviceId, sailings: 1 }]);
    // It has not left: cargo may still go on it.
    expect((await repo.comingOfServices([serviceId], companyId, "2026-11-26")).map((r) => r.id)).toEqual([dated.id, late.id, today.id, old.id]);
  });

  it("lets an export box leave the boxes on the water once it has Arrived, an import one only once Devanned (S1-Q3)", async () => {
    const companyId = randomUUID();
    const service = async (direction: "import" | "export") =>
      (await db.insert(coLoadingServiceTable).values({ companyId, name: `Service ${randomUUID().slice(0, 8)}`, serviceName: direction === "import" ? "ISHA" : "ESHA", frequency: "weekly", direction, mode: "sea_lcl" }).returning())[0]!.id;
    const [imports, exports] = [await service("import"), await service("export")];
    const importArrived = await newSailing(companyId, { serviceId: imports, stage: "arrived", departureDate: "2026-11-01" });
    const exportDeparted = await newSailing(companyId, { serviceId: exports, stage: "departed", departureDate: "2026-11-10" });
    await newSailing(companyId, { serviceId: exports, stage: "arrived", departureDate: "2026-11-05" });
    expect((await repo.onTheWaterOfServices([imports, exports], companyId)).map((r) => r.id)).toEqual([exportDeparted.id, importArrived.id]);
  });

  it("keeps an export box on its agent's list while it arrived since then, and counts what the lists stop before (Council Outlay 18)", async () => {
    const companyId = randomUUID();
    const exports = (await db.insert(coLoadingServiceTable).values({ companyId, name: `Service ${randomUUID().slice(0, 8)}`, serviceName: "ESHA", frequency: "weekly", direction: "export", mode: "sea_lcl" }).returning())[0]!.id;
    const arrived = async (stage: string, newNote: string, on: string) => {
      const s = await newSailing(companyId, { serviceId: exports, stage, departureDate: "2026-09-01" });
      await db.insert(changes).values({ companyId, sailingId: s.id, containerNo: 0, kind: "stage", oldNote: "", newNote, changedById: JANA.id, changedByName: JANA.name, changedAt: new Date(on) });
      return s.id;
    };
    const [fresh, unpacked] = [await arrived("arrived", "Arrived", "2026-12-01"), await arrived("devanned", "Devanned · 2 days late", "2026-12-02")];
    await arrived("arrived", "Arrived", "2026-08-01");
    await arrived("arrived", "Departed", "2026-12-01");
    const since = new Date("2026-10-01");
    expect((await repo.onTheWaterOfServices([exports], companyId, since)).map((r) => r.id).sort()).toEqual([fresh, unpacked].sort());
    expect(await repo.onTheWaterOfServices([exports], companyId)).toEqual([]);
    for (const departureDate of ["2026-12-20", "2027-01-05", null, "2026-06-01"]) await newSailing(companyId, { serviceId: exports, stage: "open", departureDate });
    expect(await repo.agentTotals([exports], companyId, "2026-12-31", since)).toEqual({ coming: 3, onTheWater: 2 });
    expect((await repo.comingOfServices([exports], companyId, "2026-12-31", true)).length).toBe(3);
    expect(await repo.agentTotals([exports], randomUUID(), "2026-12-31", since)).toEqual({ coming: 0, onTheWater: 0 });
  });

  it("makes the day it left the sailing's departure date in the turn that lets it leave, recorded beside the stage (S1-Q2 (b))", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId, { stage: "closed", departureDate: "2026-11-24" });
    const stage = { kind: "stage", oldAmount: null, newAmount: null, oldNote: "Closed for cargo", newNote: "Departed" };
    const row = await repo.setStageRecorded(s.id, companyId, "departed", EVA, () => stage, { cancelledStatus: "Cancelled Shipment", markLoaded: () => false, departureOnLeaving: "2026-11-25" });
    expect(row).toMatchObject({ stage: "departed", departureDate: "2026-11-25" });
    expect((await recordOf(s.id, companyId)).map((c) => [c.kind, c.oldNote, c.newNote])).toEqual([
      ["departure", "2026-11-24", "2026-11-25"],
      ["stage", "Closed for cargo", "Departed"],
    ]);
    // A change that does not make it leave moves no date.
    const back = await repo.setStageRecorded(s.id, companyId, "arrived", EVA, () => ({ ...stage, oldNote: "Departed", newNote: "Arrived" }), { cancelledStatus: "Cancelled Shipment", markLoaded: () => false, departureOnLeaving: "2026-11-26" });
    expect(back?.departureDate).toBe("2026-11-25");
  });

  it("gives a cut-off back with its hour, which the day it left did not have (Council Outlay 19, K12)", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId, { stage: "closed", cutoffDate: "2026-11-24", cutoffTime: "14:00", docsCutoffDate: "2026-11-23", docsCutoffTime: "12:00", departureDate: "2026-11-26" });
    const set = (stage: string, oldNote: string, newNote: string, departureOnLeaving?: string) =>
      repo.setStageRecorded(s.id, companyId, stage, EVA, () => ({ kind: "stage", oldAmount: null, newAmount: null, oldNote, newNote }), { cancelledStatus: "Cancelled Shipment", markLoaded: () => false, departureOnLeaving });
    expect(await set("departed", "Closed for cargo", "Departed", "2026-11-22")).toMatchObject({ cutoffDate: "2026-11-22", cutoffTime: "", docsCutoffDate: "2026-11-23" });
    expect((await recordOf(s.id, companyId)).filter((c) => c.kind === "cutoff").map((c) => [c.oldNote, c.newNote])).toEqual([["2026-11-24 14:00", "2026-11-22"]]);
    expect(await set("open", "Departed", "Open")).toMatchObject({ cutoffDate: "2026-11-24", cutoffTime: "14:00", docsCutoffTime: "12:00" });
  });

  it("moves a cut-off after the day it left to that day, in the same turn, recorded as Edit sailing records it", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId, { stage: "closed", cutoffDate: "2026-11-24", departureDate: "2026-11-26" });
    const stage = { kind: "stage", oldAmount: null, newAmount: null, oldNote: "Closed for cargo", newNote: "Departed" };
    const row = await repo.setStageRecorded(s.id, companyId, "departed", EVA, () => stage, { cancelledStatus: "Cancelled Shipment", markLoaded: () => false, departureOnLeaving: "2026-11-22" });
    expect(row).toMatchObject({ stage: "departed", departureDate: "2026-11-22", cutoffDate: "2026-11-22" });
    expect((await recordOf(s.id, companyId)).map((c) => [c.kind, c.oldNote, c.newNote, c.changedByName])).toEqual([
      ["cutoff", "2026-11-24", "2026-11-22", "Eva Malá"],
      ["departure", "2026-11-26", "2026-11-22", "Eva Malá"],
      ["stage", "Closed for cargo", "Departed", "Eva Malá"],
    ]);
    // A cut-off on or before the day it left stays, and nothing more is recorded.
    const kept = await newSailing(companyId, { stage: "closed", cutoffDate: "2026-11-20", departureDate: "2026-11-26" });
    expect(await repo.setStageRecorded(kept.id, companyId, "departed", EVA, () => stage, { cancelledStatus: "Cancelled Shipment", markLoaded: () => false, departureOnLeaving: "2026-11-22" })).toMatchObject({ cutoffDate: "2026-11-20" });
    expect((await recordOf(kept.id, companyId)).map((c) => c.kind)).toEqual(["departure", "stage"]);
  });

  it("gets its planned departure date and cut-off again when it is set back, recorded beside the stage (MJ31, fault 95)", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId, { stage: "closed", cutoffDate: "2026-11-24", departureDate: "2026-11-26" });
    const set = (stage: string, oldNote: string, newNote: string, departureOnLeaving?: string) =>
      repo.setStageRecorded(s.id, companyId, stage, EVA, () => ({ kind: "stage", oldAmount: null, newAmount: null, oldNote, newNote }), { cancelledStatus: "Cancelled Shipment", markLoaded: () => false, departureOnLeaving });
    await set("departed", "Closed for cargo", "Departed", "2026-11-22");
    expect(await set("open", "Departed", "Open")).toMatchObject({ stage: "open", departureDate: "2026-11-26", cutoffDate: "2026-11-24" });
    expect((await recordOf(s.id, companyId)).filter((c) => c.oldNote === "2026-11-22").map((c) => [c.kind, c.newNote]).sort()).toEqual([
      ["cutoff", "2026-11-24"],
      ["departure", "2026-11-26"],
    ]);
  });

  it("starts a link to a sailing that has left with the mark its judge gives, by the one who links (S1-07)", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId, { stage: "departed" });
    const shipment = randomUUID();
    expect(await repo.link(s.id, [shipment], companyId, JANA, () => ({ note: "Forgot to link", loadState: "loaded" }))).toBe("linked");
    expect((await linksOf(companyId))[0]).toMatchObject({ linkedNote: "Forgot to link", loadState: "loaded", loadStateByName: "Jana Nová" });
    // And in the sailing's changes, as a mark set by hand; a link with no mark records none, nor does a refused one.
    const marked = { kind: "load_state", newAmount: "1.00", newNote: "loaded", changedByName: "Jana Nová" };
    expect(await recordOf(s.id, companyId)).toEqual([expect.objectContaining(marked)]);
    expect(await repo.link(s.id, [shipment], companyId, JANA, () => ({ note: "", loadState: "loaded" }))).toBe("taken");
    await repo.link(s.id, [randomUUID()], companyId, JANA, open);
    expect(await recordOf(s.id, companyId)).toHaveLength(1);
  });

  it("names, when Edit sailing is refused, what differs and who changed that - not who last ticked a step (S1-10)", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId, { cutoffDate: "2026-12-01" });
    const shown = { vessel: s.vessel, voyage: s.voyage, pol: s.pol, pod: s.pod, hub: s.hub, containerType: s.containerType, containerCount: 1, cutoffDate: "2026-12-01", departureDate: null };
    const facts = (now: CoLoadingSailingRecord) => ({ vessel: now.vessel, voyage: now.voyage, pol: now.pol, pod: now.pod, hub: now.hub, containerType: now.containerType });
    await repo.setDetailsRecorded(s.id, companyId, { containerCount: 1, cutoffDate: "2026-12-05" }, EVA, (now) => ({ changes: [{ kind: "cutoff", oldAmount: null, newAmount: null, oldNote: "2026-12-01", newNote: "2026-12-05" }], facts: facts(now) }), shown);
    // Jana ticks a step of the checklist afterwards: she is not who moved the cut-off.
    await db.insert(changes).values({ companyId, sailingId: s.id, containerNo: 0, kind: "check", oldNote: "", newNote: "Booking sent", changedById: JANA.id, changedByName: JANA.name });
    const refused = await repo.setDetailsRecorded(s.id, companyId, { containerCount: 1, cutoffDate: "2026-12-02" }, JANA, (now) => ({ changes: [], facts: facts(now) }), shown).catch((err: unknown) => err);
    expect(refused).toBeInstanceOf(SailingChangedMeanwhile);
    expect(refused).toMatchObject({ by: "Eva Malá", fields: ["cut-off"] });
  });
});
