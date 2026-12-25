import { and, eq, getTableColumns, isNull, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { againOnDeadlock } from "../../../lib/db/errors";
import { withOpenInvoice } from "../lib/openInvoices";
import { byId, lockMasterJobs, lockShipments } from "./rowLocks";
import { db } from "../db/db";
import { shipmentTable } from "../schemas/shipment.schema";
import { masterJobTable } from "../schemas/masterJob.schema";
import type { LinkRewrite, MasterJobLinks, ShipmentLinks } from "../lib/contactLinks";

/** A shipment whose Customer or Customer's PIC a write changed, as they now read. */
export interface ShipmentParties {
  id: string;
  customer: string;
  customerPic: string;
}

/** What a rename or a backfill chunk changed: how many values, and the shipments to tell about. */
export interface PartyWrites {
  changed: number;
  /** The shipments whose Customer or Customer's PIC changed. */
  parties: ShipmentParties[];
}

/**
 * Reads the name to write (the Customer Database's, or a delete's last one). Called once the
 * rename holds its turn (see renameCustomer); null or an empty name leaves the copies as they are.
 */
export type CurrentName = () => Promise<string | null>;

const NOTHING: PartyWrites = { changed: 0, parties: [] };

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const PARTIES_OF = { id: shipmentTable.id, customer: shipmentTable.customer, customerPic: shipmentTable.customerPic };

// The copies of a customer's name, by the id they hold. The shipment's Customer comes first: its
// rows are the ones other services are told about.
const SHIPMENT_NAMES = [
  { id: shipmentTable.customerId, text: shipmentTable.customer, key: "customer" },
  { id: shipmentTable.shipperId, text: shipmentTable.shipper, key: "shipper" },
  { id: shipmentTable.consigneeId, text: shipmentTable.consignee, key: "consignee" },
  { id: shipmentTable.agentId, text: shipmentTable.agent, key: "agent" },
  { id: shipmentTable.principalPartyId, text: shipmentTable.principalParty, key: "principalParty" },
] as const;
const MASTER_JOB_NAMES = [
  { id: masterJobTable.shipperId, text: masterJobTable.shipper, key: "shipper" },
  { id: masterJobTable.consigneeId, text: masterJobTable.consignee, key: "consignee" },
] as const;
// The copies of a contact's name: by the contact's id and the party it is a contact of.
const SHIPMENT_CONTACTS = [
  { id: shipmentTable.customerPicContactId, party: shipmentTable.customerId, text: shipmentTable.customerPic, key: "customerPic" },
  { id: shipmentTable.shipperContactId, party: shipmentTable.shipperId, text: shipmentTable.shipperContact, key: "shipperContact" },
  { id: shipmentTable.consigneeContactId, party: shipmentTable.consigneeId, text: shipmentTable.consigneeContact, key: "consigneeContact" },
  { id: shipmentTable.agentPicContactId, party: shipmentTable.agentId, text: shipmentTable.agentPic, key: "agentPic" },
] as const;

const liveShipment = (companyId: string) => and(eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt));
// followsPartyRenames (lib/shipmentEditRule) in SQL: an invoiced shipment - its Invoicing Status
// Invoiced, however it is written - keeps the names it was billed with; a rename skips it.
const FOLLOWS_RENAMES = sql`lower(btrim(${shipmentTable.invoicingStatus})) <> 'invoiced'`;

/**
 * Of these shipments, those with an issued, not credited invoice (Invoicing's own count): they keep the
 * names they were billed with too (n12). A charge added after invoicing sends a job back to Not
 * Invoiced while its invoice stands - the Invoicing Status alone would let a rename reach the names the
 * invoice was made out to. Asked only of the shipments a rename would change; a failure is thrown, so
 * the rename is rolled back and its event delivered again.
 */
const billedAmong = withOpenInvoice;

/** The rename's own conditions, and none of the shipments that keep their names for an open invoice. */
const notBilled = (billed: string[]) => (billed.length ? notInArray(shipmentTable.id, billed) : undefined);
const liveMasterJob = (companyId: string) => and(eq(masterJobTable.companyId, companyId), isNull(masterJobTable.deletedAt));

/** Each value of `from` still as it was read (null compared as null): an edit made since wins. */
const stillAs = (columns: Record<string, PgColumn>, from: Record<string, unknown>): SQL[] =>
  Object.entries(from).map(([key, value]) => sql`${columns[key]!} IS NOT DISTINCT FROM ${value ?? null}`);

// Renames of one record take turns, and each reads the name only once it has its turn (the lock
// lasts until the transaction ends). So a rename that read an older name can never commit after
// one that read the newer: events delivered late, twice or out of order leave the current name.
const takeTurn = (tx: Tx, key: string) => tx.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);

// The rewrites below leave updatedAt alone: nobody edited the shipment, the Customer Database
// renamed what it names (as the people backfill does, shipment.repository rewritePeople). They
// write no history lines either, for the same reason. The rows are locked first, in the one order
// (./rowLocks) - once Invoicing has answered, so nothing waits for it while they are held.
class PartyLinksRepository {
  /**
   * Writes a customer's current name into the company's live copies that hold its id and differ:
   * a shipment's Customer, Shipper, Consignee, Agent and Principal Party (not on an invoiced
   * shipment, nor one with an open invoice: billedAmong), a master job's Shipper and Consignee - in
   * one transaction.
   */
  async renameCustomer(companyId: string, customerId: string, currentName: CurrentName): Promise<PartyWrites> {
    return againOnDeadlock(() => db.transaction(async (tx) => {
      await takeTurn(tx, `shipments-customer-rename:${companyId}:${customerId}`);
      const name = await currentName();
      if (!name?.trim()) return NOTHING;
      const renamed = and(liveShipment(companyId), FOLLOWS_RENAMES, or(...SHIPMENT_NAMES.map(({ id, text }) => and(eq(id, customerId), ne(text, name)))));
      const candidates = await tx.select({ id: shipmentTable.id }).from(shipmentTable).where(renamed);
      const billed = candidates.length ? await billedAmong(companyId, candidates.map((r) => r.id)) : [];
      await lockMasterJobs(tx, and(liveMasterJob(companyId), or(...MASTER_JOB_NAMES.map(({ id, text }) => and(eq(id, customerId), ne(text, name))))));
      await lockShipments(tx, and(renamed, notBilled(billed)));
      let changed = 0;
      let parties: ShipmentParties[] = [];
      for (const { id, text, key } of SHIPMENT_NAMES) {
        const rows = await tx
          .update(shipmentTable)
          .set({ [key]: name })
          .where(and(liveShipment(companyId), FOLLOWS_RENAMES, notBilled(billed), eq(id, customerId), ne(text, name)))
          .returning(PARTIES_OF);
        if (key === "customer") parties = rows;
        changed += rows.length;
      }
      for (const { id, text, key } of MASTER_JOB_NAMES) {
        const rows = await tx
          .update(masterJobTable)
          .set({ [key]: name })
          .where(and(liveMasterJob(companyId), eq(id, customerId), ne(text, name)))
          .returning({ id: masterJobTable.id });
        changed += rows.length;
      }
      return { changed, parties };
    }));
  }

  /**
   * Writes a contact's current name into the company's live shipments that link to it - as
   * Customer's PIC, Shipper or Consignee Contact, Agent's PIC - where it is still a contact of that
   * party and the name differs, and the shipment is not invoiced nor has an open invoice, in one transaction.
   */
  async renameContact(companyId: string, customerId: string, contactId: string, currentName: CurrentName): Promise<PartyWrites> {
    return againOnDeadlock(() => db.transaction(async (tx) => {
      await takeTurn(tx, `shipments-contact-rename:${companyId}:${contactId}`);
      const name = await currentName();
      if (!name?.trim()) return NOTHING;
      const renamed = and(liveShipment(companyId), FOLLOWS_RENAMES, or(...SHIPMENT_CONTACTS.map(({ id, party, text }) => and(eq(id, contactId), eq(party, customerId), ne(text, name)))));
      const candidates = await tx.select({ id: shipmentTable.id }).from(shipmentTable).where(renamed);
      const billed = candidates.length ? await billedAmong(companyId, candidates.map((r) => r.id)) : [];
      await lockShipments(tx, and(renamed, notBilled(billed)));
      let changed = 0;
      let parties: ShipmentParties[] = [];
      for (const { id, party, text, key } of SHIPMENT_CONTACTS) {
        const rows = await tx
          .update(shipmentTable)
          .set({ [key]: name })
          .where(and(liveShipment(companyId), FOLLOWS_RENAMES, notBilled(billed), eq(id, contactId), eq(party, customerId), ne(text, name)))
          .returning(PARTIES_OF);
        if (key === "customerPic") parties = rows;
        changed += rows.length;
      }
      return { changed, parties };
    }));
  }

  /** The company's live shipments whose Customer is the customer: who a repeated customer rename tells. */
  async partiesOfCustomer(companyId: string, customerId: string): Promise<ShipmentParties[]> {
    return db
      .select(PARTIES_OF)
      .from(shipmentTable)
      .where(and(liveShipment(companyId), eq(shipmentTable.customerId, customerId)));
  }

  /** The company's live shipments whose Customer's PIC is the contact (of that customer): who a repeated contact rename tells. */
  async partiesOfContact(companyId: string, customerId: string, contactId: string): Promise<ShipmentParties[]> {
    return db
      .select(PARTIES_OF)
      .from(shipmentTable)
      .where(and(liveShipment(companyId), eq(shipmentTable.customerPicContactId, contactId), eq(shipmentTable.customerId, customerId)));
  }

  /** The party names and contacts of the company's live shipments and master jobs: what the links backfill reads. */
  async linksOf(companyId: string): Promise<{ shipments: ShipmentLinks[]; masterJobs: MasterJobLinks[] }> {
    const [shipments, masterJobs] = await Promise.all([
      db
        .select({
          id: shipmentTable.id,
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
          customerPic: shipmentTable.customerPic,
          customerPicContactId: shipmentTable.customerPicContactId,
          shipperContact: shipmentTable.shipperContact,
          shipperContactId: shipmentTable.shipperContactId,
          consigneeContact: shipmentTable.consigneeContact,
          consigneeContactId: shipmentTable.consigneeContactId,
          agentPic: shipmentTable.agentPic,
          agentPicContactId: shipmentTable.agentPicContactId,
          invoicingStatus: shipmentTable.invoicingStatus,
        })
        .from(shipmentTable)
        .where(liveShipment(companyId)),
      db
        .select({
          id: masterJobTable.id,
          shipperId: masterJobTable.shipperId,
          shipper: masterJobTable.shipper,
          consigneeId: masterJobTable.consigneeId,
          consignee: masterJobTable.consignee,
        })
        .from(masterJobTable)
        .where(liveMasterJob(companyId)),
    ]);
    return { shipments, masterJobs };
  }

  /**
   * Applies a chunk of the backfill's rewrites in one transaction. A row is changed only while it
   * still holds every value its rewrite was planned from, so an edit made since the read is kept,
   * and while it is not invoiced: one invoiced since the read keeps its names too - as does one with
   * an open invoice whatever its Invoicing Status (n12).
   */
  async applyLinks(
    companyId: string,
    rewrites: { shipments: LinkRewrite<ShipmentLinks>[]; masterJobs: LinkRewrite<MasterJobLinks>[] },
  ): Promise<PartyWrites> {
    if (!rewrites.shipments.length && !rewrites.masterJobs.length) return NOTHING;
    const shipmentColumns = getTableColumns(shipmentTable);
    const masterJobColumns = getTableColumns(masterJobTable);
    const billed = new Set(rewrites.shipments.length ? await billedAmong(companyId, rewrites.shipments.map((r) => r.id)) : []);
    // Master jobs before shipments, each by its id: the one order of the locks (./rowLocks).
    const inOrder = <T extends { id: string }>(rows: T[]): T[] => [...rows].sort(byId);
    return againOnDeadlock(() => db.transaction(async (tx: Tx) => {
      let changed = 0;
      const parties: ShipmentParties[] = [];
      for (const { id, from, to, values } of inOrder(rewrites.masterJobs)) {
        const [row] = await tx
          .update(masterJobTable)
          .set(to)
          .where(and(liveMasterJob(companyId), eq(masterJobTable.id, id), ...stillAs(masterJobColumns, from)))
          .returning({ id: masterJobTable.id });
        if (row) changed += values;
      }
      for (const { id, from, to, values } of inOrder(rewrites.shipments)) {
        if (billed.has(id)) continue;
        const [row] = await tx
          .update(shipmentTable)
          .set(to)
          .where(and(liveShipment(companyId), FOLLOWS_RENAMES, eq(shipmentTable.id, id), ...stillAs(shipmentColumns, from)))
          .returning(PARTIES_OF);
        if (!row) continue;
        changed += values;
        if ("customer" in to || "customerPic" in to) parties.push(row);
      }
      return { changed, parties };
    }));
  }
}

export const partyLinksRepository = new PartyLinksRepository();
