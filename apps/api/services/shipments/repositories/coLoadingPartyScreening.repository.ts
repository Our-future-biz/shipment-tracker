import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { ScreeningResult } from "../../../lib/screening";
import { db, type Tx } from "../db/db";
import { coLoadingPartyScreeningTable as screenings } from "../schemas/coLoadingPartyScreening.schema";
import { coLoadingSailingTable as sailings } from "../schemas/coLoadingSailing.schema";
import { coLoadingSailingShipmentTable as links } from "../schemas/coLoadingSailingShipment.schema";
import { shipmentTable } from "../schemas/shipment.schema";
import { nameKeyOf, shipmentsTyping, typedNameKeysOf, type ShipmentParties, type TypedScreening } from "../lib/coLoadingScreening";

/** A screening of a name typed by hand as it is recorded: what it found, against which lists, the note, and who. */
export interface TypedScreeningWrite {
  partyName: string;
  result: ScreeningResult;
  lists: string;
  note: string;
  screenedBy: string;
  screenedByUserId: string | null;
}

/** How a typed party's screening went: recorded on every shipment of the sailing that carries the name; no such shipment; or the sailing is gone. */
export type TypedScreeningOutcome = { recorded: number } | "none" | "gone";

/** A shipment's parties as the screening reads them. */
const partyColumns = {
  shipmentId: shipmentTable.id,
  jobNumber: shipmentTable.jobNumber,
  status: shipmentTable.status,
  customerId: shipmentTable.customerId,
  customer: shipmentTable.customer,
  shipperId: shipmentTable.shipperId,
  shipper: shipmentTable.shipper,
  consigneeId: shipmentTable.consigneeId,
  consignee: shipmentTable.consignee,
  agentId: shipmentTable.agentId,
  agent: shipmentTable.agent,
  principalPartyId: shipmentTable.principalPartyId,
  principalParty: shipmentTable.principalParty,
};

/** A shipment's parties as the names typed on it are read: its id and the three parties. */
type PartyNames = Pick<ShipmentParties, "shipmentId" | "customerId" | "customer" | "shipperId" | "shipper" | "consigneeId" | "consignee" | "agentId" | "agent" | "principalPartyId" | "principalParty">;

/** A screening as the rules read it: what it found, the lists, the note, who, when, and on which shipment. */
const screeningColumns = {
  nameKey: screenings.nameKey,
  result: screenings.result,
  lists: screenings.lists,
  note: screenings.note,
  by: screenings.screenedBy,
  at: screenings.createdAt,
  recordedOn: shipmentTable.jobNumber,
};

/**
 * The newest clear, possible match and match of each of these names typed by hand, on any of the
 * company's shipments (Review money M2, Review 2 R2-M1): a hit is of the name, so it counts wherever
 * the name is typed - a match recorded on one sailing's card is a match on the next sailing that
 * carries the name, and in Link shipments before that - and with no hit, the newest clear of the name
 * decides. A shipment deleted since keeps its screening of the name: the name was screened all the
 * same. With the job number of the shipment it was recorded with. One read whatever their number,
 * at most three rows a name (index co_loading_party_screening_name_idx).
 */
async function newestOfNames(reader: typeof db | Tx, companyId: string, nameKeys: readonly string[]): Promise<TypedScreening[]> {
  if (nameKeys.length === 0) return [];
  const rows = await reader
    .selectDistinctOn([screenings.nameKey, screenings.result], screeningColumns)
    .from(screenings)
    .innerJoin(shipmentTable, and(eq(shipmentTable.id, screenings.shipmentId), eq(shipmentTable.companyId, companyId)))
    .where(and(eq(screenings.companyId, companyId), inArray(screenings.nameKey, [...nameKeys]), isNull(screenings.deletedAt)))
    .orderBy(screenings.nameKey, screenings.result, desc(screenings.createdAt), desc(screenings.id));
  return rows.map(({ at, ...row }) => ({ ...row, at: at.toISOString() }));
}

/**
 * Each of these shipments' own newest screening of each of these names, marked `own` (Review 2,
 * R2-M1): a clear made after the name's hits counts only on the shipments it was recorded with - a
 * manager's decision about their party - so each shipment's own is read beside the name's. One read
 * whatever their number (index co_loading_party_screening_shipment_idx).
 */
async function ownNewestOf(reader: typeof db | Tx, companyId: string, shipmentIds: readonly string[], nameKeys: readonly string[]): Promise<(TypedScreening & { shipmentId: string })[]> {
  if (shipmentIds.length === 0 || nameKeys.length === 0) return [];
  const rows = await reader
    .selectDistinctOn([screenings.shipmentId, screenings.nameKey], { shipmentId: screenings.shipmentId, ...screeningColumns })
    .from(screenings)
    .innerJoin(shipmentTable, and(eq(shipmentTable.id, screenings.shipmentId), eq(shipmentTable.companyId, companyId)))
    .where(and(eq(screenings.companyId, companyId), inArray(screenings.shipmentId, [...new Set(shipmentIds)]), inArray(screenings.nameKey, [...nameKeys]), isNull(screenings.deletedAt)))
    .orderBy(screenings.shipmentId, screenings.nameKey, desc(screenings.createdAt), desc(screenings.id));
  return rows.map(({ at, ...row }) => ({ ...row, at: at.toISOString(), own: true }));
}

/** One shipment's entries for one name: the name's newest of each result anywhere, and the shipment's own newest. */
const entriesOf = (shipmentId: string, nameKey: string, anywhere: readonly TypedScreening[], own: readonly (TypedScreening & { shipmentId: string })[]): TypedScreening[] => [
  ...anywhere.filter((t) => t.nameKey === nameKey),
  ...own.filter((o) => o.shipmentId === shipmentId && o.nameKey === nameKey).map(({ shipmentId: _of, ...entry }) => entry),
];

// The screenings the desk records for parties typed by hand on Co-Loading shipments (Test Council S2-Q3).
class CoLoadingPartyScreeningRepository {
  /**
   * What each of these shipments' reading takes of the names it types by hand, by shipment id
   * (lib/coLoadingScreening typedNameScreening says which counts): each name's newest clear, possible
   * match and match on any of the company's shipments, not only on these (Review money M2), and the
   * shipment's own newest of it (Review 2, R2-M1). Two reads whatever their number; a shipment that
   * types no screened name is left out.
   */
  async typedOf(shipments: readonly PartyNames[], companyId: string): Promise<Map<string, TypedScreening[]>> {
    const keys = typedNameKeysOf(shipments);
    const anywhere = await newestOfNames(db, companyId, keys);
    const own = anywhere.length > 0 ? await ownNewestOf(db, companyId, shipments.map((s) => s.shipmentId), keys) : [];
    const out = new Map<string, TypedScreening[]>();
    for (const s of shipments) {
      const typed = typedNameKeysOf([s]).flatMap((key) => entriesOf(s.shipmentId, key, anywhere, own));
      if (typed.length > 0) out.set(s.shipmentId, typed);
    }
    return out;
  }

  /** These live shipments of the company with their parties and what their reading takes of their typed names (typedOf; Test Council S2-Q2, Review 2 R2-M1), by job number. */
  async partiesOfShipments(shipmentIds: string[], companyId: string): Promise<ShipmentParties[]> {
    if (shipmentIds.length === 0) return [];
    const rows = await db
      .select(partyColumns)
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), inArray(shipmentTable.id, shipmentIds), isNull(shipmentTable.deletedAt)))
      .orderBy(asc(shipmentTable.jobNumber));
    const typed = await this.typedOf(rows, companyId);
    return rows.map((r) => (typed.has(r.shipmentId) ? { ...r, typed: typed.get(r.shipmentId) } : r));
  }

  /**
   * Records the screening of a name typed by hand on every live shipment of the sailing that carries
   * it, cancelled ones left out, in one transaction. The sailing is locked first - a link, a move and
   * a removal of its shipments wait for it - so the shipments are as they were read. Then the name
   * takes its turn, whichever sailing's card it is screened on, and `judge` is asked on what each
   * shipment that carries the name reads of it - the name's newest of each result on any of the
   * company's shipments and the shipment's own newest, as typedOf hands it (a throw refuses; Review
   * money M2, Review 2 R2-M1): a clear and somebody's match recorded at once, on this sailing or
   * another, are judged in turn. The screening is written on those shipments only.
   */
  async recordTyped(
    sailingId: string,
    companyId: string,
    write: TypedScreeningWrite,
    cancelledStatus: string,
    judge: (onShipments: readonly (readonly TypedScreening[])[]) => void,
  ): Promise<TypedScreeningOutcome> {
    return db.transaction(async (tx) => {
      const [sailing] = await tx
        .select({ id: sailings.id })
        .from(sailings)
        .where(and(eq(sailings.id, sailingId), eq(sailings.companyId, companyId), isNull(sailings.deletedAt)))
        .for("update");
      if (!sailing) return "gone";
      const aboard = await tx
        .select(partyColumns)
        .from(links)
        .innerJoin(shipmentTable, eq(shipmentTable.id, links.shipmentId))
        .where(and(eq(links.companyId, companyId), eq(links.sailingId, sailingId), isNull(links.deletedAt), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt)));
      const carrying = shipmentsTyping(aboard, write.partyName, cancelledStatus);
      if (carrying.length === 0) return "none";
      const nameKey = nameKeyOf(write.partyName);
      // One name's screenings take turns across the company's sailings until this one is written: the
      // second is judged on the first, so a clear never lands unseen after a match recorded elsewhere.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`co-loading-typed-screening:${companyId}:${nameKey}`}))`);
      const anywhere = await newestOfNames(tx, companyId, [nameKey]);
      const own = anywhere.length > 0 ? await ownNewestOf(tx, companyId, carrying, [nameKey]) : [];
      judge(carrying.map((shipmentId) => entriesOf(shipmentId, nameKey, anywhere, own)));
      const now = new Date();
      await tx.insert(screenings).values(carrying.map((shipmentId) => ({ companyId, shipmentId, sailingId, nameKey, ...write, createdAt: now, updatedAt: now })));
      return { recorded: carrying.length };
    });
  }
}

export const coLoadingPartyScreeningRepository = new CoLoadingPartyScreeningRepository();
