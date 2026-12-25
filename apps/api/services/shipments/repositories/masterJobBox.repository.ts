import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { db } from "../db/db";
import { masterJobTable } from "../schemas/masterJob.schema";
import { masterJobContainerTable } from "../schemas/masterJobContainer.schema";
import { shipmentTable } from "../schemas/shipment.schema";
import { containerTable } from "../schemas/container.schema";
import { FULL_LOAD } from "../lib/masterJobSync";

/** What a warehouse container reads of the live Master Jobs among some ids, read together. */
export interface MasterJobBoxFacts {
  masterJobs: {
    id: string;
    mczNumber: string;
    loadType: string;
    tradeDirection: string;
    freightMode: string;
    bookingNumber: string;
    masterBolNumber: string;
    vessel: string;
    voyage: string;
    pod: string;
    shippingLine: string;
  }[];
  /** Their own container lines, in each one's order. */
  lines: { masterJobId: string; containerNumber: string; sealNumber: string; type: string; shipmentIds: string[] }[];
  /** Their live houses. */
  houses: { id: string; jobNumber: string; masterJobId: string; freightMode: string; status: string }[];
  /** The containers of a Full Load's houses (its lines are read from them), in the houses' order. */
  houseContainers: { shipmentId: string; containerNumber: string; sealNumber: string; type: string }[];
}

// The warehouse's Containers tab asked a full master job detail (houses, cargo lines, dimensions)
// for each box, one after another (review of Test Council fix step 4). These are the four reads a
// box needs, whatever the number of Master Jobs.
class MasterJobBoxRepository {
  async facts(companyId: string, ids: readonly string[]): Promise<MasterJobBoxFacts> {
    const none: MasterJobBoxFacts = { masterJobs: [], lines: [], houses: [], houseContainers: [] };
    if (!ids.length) return none;
    const mj = masterJobTable;
    const masterJobs = await db
      .select({
        id: mj.id,
        mczNumber: mj.mczNumber,
        loadType: mj.loadType,
        tradeDirection: mj.tradeDirection,
        freightMode: mj.freightMode,
        bookingNumber: mj.bookingNumber,
        masterBolNumber: mj.masterBolNumber,
        vessel: mj.vessel,
        voyage: mj.voyage,
        pod: mj.pod,
        shippingLine: mj.shippingLine,
      })
      .from(mj)
      .where(and(eq(mj.companyId, companyId), inArray(mj.id, [...ids]), isNull(mj.deletedAt)));
    if (!masterJobs.length) return none;
    const live = masterJobs.map((m) => m.id);
    const l = masterJobContainerTable;
    const s = shipmentTable;
    const [lines, houses] = await Promise.all([
      db
        .select({ masterJobId: l.masterJobId, containerNumber: l.containerNumber, sealNumber: l.sealNumber, type: l.type, shipmentIds: l.shipmentIds })
        .from(l)
        .where(and(eq(l.companyId, companyId), inArray(l.masterJobId, live), isNull(l.deletedAt)))
        .orderBy(asc(l.position), asc(l.createdAt)),
      db
        .select({ id: s.id, jobNumber: s.jobNumber, masterJobId: s.masterJobId, freightMode: s.freightMode, status: s.status })
        .from(s)
        .where(and(eq(s.companyId, companyId), inArray(s.masterJobId, live), isNull(s.deletedAt))),
    ]);
    const fullLoad = new Set(masterJobs.filter((m) => m.loadType === FULL_LOAD).map((m) => m.id));
    const fullHouses = houses.filter((h) => h.masterJobId && fullLoad.has(h.masterJobId)).map((h) => h.id);
    const c = containerTable;
    const houseContainers = fullHouses.length
      ? await db
          .select({ shipmentId: c.shipmentId, containerNumber: c.containerNumber, sealNumber: c.sealNumber, type: c.type })
          .from(c)
          .where(and(eq(c.companyId, companyId), inArray(c.shipmentId, fullHouses), isNull(c.deletedAt)))
          .orderBy(asc(c.position), asc(c.createdAt))
      : [];
    return { masterJobs, lines, houses: houses.map((h) => ({ ...h, masterJobId: h.masterJobId! })), houseContainers };
  }
}

export const masterJobBoxRepository = new MasterJobBoxRepository();
