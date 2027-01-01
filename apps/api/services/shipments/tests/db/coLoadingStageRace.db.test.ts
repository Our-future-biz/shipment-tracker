import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";

// The names on the record are looked up in auth; the screening card asks the Customer Database (no party aboard here).
vi.mock("~encore/clients", () => ({
  auth: { userLookup: async ({ ids }: { ids: string[] }) => ({ users: ids.map((id) => ({ id, name: `User ${id.slice(0, 4)}`, email: "" })) }) },
  customers: { _internalScreeningOf: async () => ({ parties: [] }) },
  fx: {},
  invoicing: {},
  warehouse: {},
}));

import { db } from "../../db/db";
import { coLoadingBoxCostChangeTable as changes } from "../../schemas/coLoadingBoxCost.schema";
import { coLoadingSailingTable as sailings } from "../../schemas/coLoadingSailing.schema";
import { coLoadingServiceTable } from "../../schemas/coLoadingService.schema";
import { coLoadingSailingService } from "../../services/coLoadingSailing.service";

// Fix step 1's review, against the shipments database: a stage call that changes nothing must not let what follows a
// change - the day it left, the clearing of the ATD - be done anyway. Two colleagues confirming Departed at the same
// moment with different days: the second waits for the sailing's lock, finds it Departed and is refused, so its day
// is not written over the first one's ATDs. Runs only under `encore test` (SHIPMENTS_DB_TESTS=1 encore test
// services/shipments/tests/db).

const newSailing = async (more: Partial<typeof sailings.$inferInsert> = {}) => {
  const companyId = randomUUID();
  const [service] = await db.insert(coLoadingServiceTable).values({ companyId, name: `Service ${randomUUID().slice(0, 8)}`, serviceName: "ISHA", frequency: "weekly", direction: "import", mode: "sea_lcl" }).returning();
  const [row] = await db
    .insert(sailings)
    .values({ companyId, serviceId: service!.id, vessel: "WEEK 51", voyage: "", pol: "Shanghai (CNSHA)", pod: "Hamburg (DEHAM)", hub: "Praha (CZPRG)", containerType: "40' HC", departureDate: "2026-11-20", stage: "closed", ...more })
    .returning();
  return row!;
};
const stageChanges = (s: { id: string; companyId: string }) => db.select().from(changes).where(and(eq(changes.companyId, s.companyId), eq(changes.sailingId, s.id), eq(changes.kind, "stage")));

describe("two Departed at the same moment (fix step 1, S1-02, S1-08)", () => {
  it("lets one leave with its day; the other is refused under the lock, and writes no day", async () => {
    // Its box has its number and its seal: without them only a manager lets it leave (Council Outlay 19, C3), which is not what is raced here.
    const s = await newSailing({ agentBox: { masterBolNumber: "", bookingNumber: "", stuffingDate: null, containers: [{ containerNumber: "MSKU6119029", sealNumber: "CZ1", tareKg: null, vgmKg: null }] } });
    const [jana, eva] = [{ userID: randomUUID(), companyID: s.companyId, role: "user" }, { userID: randomUUID(), companyID: s.companyId, role: "user" }];
    const results = await Promise.allSettled([
      coLoadingSailingService.setStage(s.id, "departed", jana, { markLoaded: true, departureDate: "2026-11-24" }),
      coLoadingSailingService.setStage(s.id, "departed", eva, { markLoaded: true, departureDate: "2026-11-25" }),
    ]);
    const won = results.findIndex((r) => r.status === "fulfilled");
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const lost = results[1 - won] as PromiseRejectedResult;
    expect(lost.reason).toMatchObject({ code: "failed_precondition", message: "This sailing is set to Departed already: no actual departure was written. Read the sailing again." });
    // The winner's day is the sailing's departure date; one stage change on its record.
    const [row] = await db.select().from(sailings).where(eq(sailings.id, s.id));
    expect(row).toMatchObject({ stage: "departed", departureDate: won === 0 ? "2026-11-24" : "2026-11-25" });
    expect(await stageChanges(s)).toHaveLength(1);
  });

  it("refuses clearing the ATD with a call that sets back nothing, whoever sends it", async () => {
    const s = await newSailing({ stage: "departed" });
    const manager = { userID: randomUUID(), companyID: s.companyId, role: "manager" };
    await expect(coLoadingSailingService.setStage(s.id, "departed", { ...manager, role: "user" }, { clearAtd: true })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(coLoadingSailingService.setStage(s.id, "departed", manager, { clearAtd: true })).rejects.toMatchObject({ code: "invalid_argument" });
    // A manager's set-back does it.
    await expect(coLoadingSailingService.setStage(s.id, "closed", manager, { clearAtd: true })).resolves.toMatchObject({ stage: "closed" });
    expect(await stageChanges(s)).toHaveLength(1);
  });
});
