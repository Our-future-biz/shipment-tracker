import { eq, and, or, isNull, asc, gte, inArray, sql, type SQL } from "drizzle-orm";
import { TenantRepository } from "../../../lib/db/repository";
import { db, type Tx } from "../db/db";
import { shipmentClaimTable, type NewShipmentClaimRecord, type ShipmentClaimRecord } from "../schemas/shipmentClaim.schema";
import { shipmentTable } from "../schemas/shipment.schema";

/** The fields of a claim a user fills in, and the stamps of closing one. */
export type ClaimFields = Partial<
  Pick<
    NewShipmentClaimRecord,
    | "cargoState"
    | "note"
    | "lateNoticeConfirmedAt"
    | "lateNoticeConfirmedBy"
    | "supplier"
    | "invoiceNumber"
    | "reason"
    | "amount"
    | "noticeDate"
    | "supplierInvoiceId"
    | "claimAmount"
    | "claimCurrency"
    | "status"
    | "closedAt"
    | "closedBy"
    | "ownerUserId"
    | "ownerName"
    | "insurerNotifiedOn"
    | "settledAmount"
    | "settledCurrency"
    | "decisionByUserId"
  >
>;

/** Where a claim's writes go: the database, or the transaction they are part of. */
type Writer = Tx | typeof db;

/** The statuses in which a claim is still open, by kind (lib/cargoClaim isOpenClaim says the same). */
const OPEN_CLAIM = sql`((c.kind = 'cargo' AND c.status IN ('open', 'notified', 'with_insurer')) OR (c.kind = 'cost' AND c.status = 'open'))`;

const claimOf = (id: string, shipmentId: string, companyId: string) =>
  and(
    eq(shipmentClaimTable.id, id),
    eq(shipmentClaimTable.shipmentId, shipmentId),
    eq(shipmentClaimTable.companyId, companyId),
    isNull(shipmentClaimTable.deletedAt),
  );

class ShipmentClaimRepository extends TenantRepository<typeof shipmentClaimTable> {
  constructor() {
    super(db, shipmentClaimTable, "shipment_claim");
  }

  async listByShipmentId(shipmentId: string, companyId: string): Promise<ShipmentClaimRecord[]> {
    return this.db
      .select()
      .from(shipmentClaimTable)
      .where(and(eq(shipmentClaimTable.companyId, companyId), eq(shipmentClaimTable.shipmentId, shipmentId), isNull(shipmentClaimTable.deletedAt)))
      .orderBy(asc(shipmentClaimTable.createdAt));
  }

  /** One live claim of the shipment; `lock` holds it for the rest of the transaction `tx` (a change of it is decided on it). */
  async findClaim(id: string, shipmentId: string, companyId: string, tx: Writer = db, lock = false): Promise<ShipmentClaimRecord | null> {
    const read = tx.select().from(shipmentClaimTable).where(claimOf(id, shipmentId, companyId)).limit(1);
    const [row] = lock ? await read.for("update") : await read;
    return row ?? null;
  }

  /** Runs `work` in one transaction: a claim, its job's history and its Claim field are written together. */
  async inTransaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return db.transaction(work);
  }

  /** The claims filed from these Trucking exceptions, deleted ones too (a deleted one is no longer pressed). */
  async byTruckingExceptions(companyId: string, exceptionIds: string[], tx: Writer = db): Promise<ShipmentClaimRecord[]> {
    if (!exceptionIds.length) return [];
    return tx
      .select()
      .from(shipmentClaimTable)
      .where(and(eq(shipmentClaimTable.companyId, companyId), inArray(shipmentClaimTable.truckingExceptionId, exceptionIds)));
  }

  /** The cargo claim opened by this Trucking damage / shortage (Owl Council 3, S5), a deleted one too. */
  async byTruckingCargoException(companyId: string, exceptionId: string, tx: Writer = db): Promise<ShipmentClaimRecord | null> {
    const [row] = await tx
      .select()
      .from(shipmentClaimTable)
      .where(and(eq(shipmentClaimTable.companyId, companyId), eq(shipmentClaimTable.truckingCargoExceptionId, exceptionId)))
      .limit(1);
    return row ?? null;
  }

  /** A new claim of the company's. */
  async insertClaim(companyId: string, data: Omit<NewShipmentClaimRecord, "companyId">, tx: Writer = db): Promise<ShipmentClaimRecord> {
    const [row] = await tx.insert(shipmentClaimTable).values({ ...data, companyId }).returning();
    return row!;
  }

  /**
   * Of these shipments, those with a live claim still open, of either kind - a cargo claim open, notified or with the
   * insurer; a claim on costs open (those are its only open status): Warehouse's retention keeps a driver's
   * evidence of the job while one is (Review 5, M3). Each once; nothing is read for no ids.
   */
  async shipmentIdsWithOpenClaims(companyId: string, shipmentIds: readonly string[], closedSince?: Date): Promise<string[]> {
    if (!shipmentIds.length) return [];
    const c = shipmentClaimTable;
    const open = inArray(c.status, ["open", "notified", "with_insurer"]);
    const rows = await this.db
      .selectDistinct({ shipmentId: c.shipmentId })
      .from(c)
      .where(and(eq(c.companyId, companyId), isNull(c.deletedAt), closedSince ? or(open, gte(c.closedAt, closedSince)) : open, inArray(c.shipmentId, [...shipmentIds])));
    return rows.map((r) => r.shipmentId);
  }

  /**
   * The company's OPEN live claims on the shipment itself (cargo: open, notified, with the insurer)
   * on any of `shipmentIds`, the oldest first: what Shipments → Managers' claim signals go by
   * (lib/managersCockpitClaims) - when it was raised, its status, the days the carrier and the
   * insurer were told, and the typed fields that tell a claim from a row nobody filled in. One
   * statement by the jobs' ids; nothing is read for no ids.
   */
  async openCargoClaimsByShipmentIds(companyId: string, shipmentIds: readonly string[]) {
    if (!shipmentIds.length) return [];
    return this.db
      .select({
        id: shipmentClaimTable.id,
        shipmentId: shipmentClaimTable.shipmentId,
        createdAt: shipmentClaimTable.createdAt,
        status: shipmentClaimTable.status,
        cargoState: shipmentClaimTable.cargoState,
        note: shipmentClaimTable.note,
        claimAmount: shipmentClaimTable.claimAmount,
        claimCurrency: shipmentClaimTable.claimCurrency,
        noticeDate: shipmentClaimTable.noticeDate,
        lateNoticeConfirmedAt: shipmentClaimTable.lateNoticeConfirmedAt,
        insurerNotifiedOn: shipmentClaimTable.insurerNotifiedOn,
      })
      .from(shipmentClaimTable)
      .where(
        and(
          eq(shipmentClaimTable.companyId, companyId),
          eq(shipmentClaimTable.kind, "cargo"),
          inArray(shipmentClaimTable.status, ["open", "notified", "with_insurer"]),
          isNull(shipmentClaimTable.deletedAt),
          inArray(shipmentClaimTable.shipmentId, [...shipmentIds]),
        ),
      )
      .orderBy(asc(shipmentClaimTable.createdAt), asc(shipmentClaimTable.id));
  }

  /**
   * The company's live claims on costs of live shipments that are on any of `shipmentIds` or raised
   * against any of `supplierInvoiceIds`, the oldest first. A deleted shipment's claims are not shown,
   * so they hold no supplier invoice either. Nothing is read when both lists are empty.
   */
  async listCostClaims(companyId: string, shipmentIds: string[], supplierInvoiceIds: string[]): Promise<ShipmentClaimRecord[]> {
    const matches: SQL[] = [];
    if (shipmentIds.length) matches.push(inArray(shipmentClaimTable.shipmentId, shipmentIds));
    if (supplierInvoiceIds.length) matches.push(inArray(shipmentClaimTable.supplierInvoiceId, supplierInvoiceIds));
    if (!matches.length) return [];
    const rows = await this.db
      .select({ claim: shipmentClaimTable })
      .from(shipmentClaimTable)
      .innerJoin(shipmentTable, eq(shipmentTable.id, shipmentClaimTable.shipmentId))
      .where(
        and(
          eq(shipmentClaimTable.companyId, companyId),
          eq(shipmentClaimTable.kind, "cost"),
          isNull(shipmentClaimTable.deletedAt),
          eq(shipmentTable.companyId, companyId),
          isNull(shipmentTable.deletedAt),
          or(...matches),
        ),
      )
      .orderBy(asc(shipmentClaimTable.createdAt), asc(shipmentClaimTable.id));
    return rows.map((r) => r.claim);
  }

  /**
   * The company's OPEN live claims on costs on any of `shipmentIds`, the oldest first: what the
   * Money tab of Shipments → Managers says of them (lib/managersMoney) - the claimed amount and
   * currency, the supplier invoice it is tied to, when it was raised, and the typed fields that
   * tell a claim from a row nobody filled in. One statement, by the jobs' ids (the jobs were read
   * as live ones of the company, so the shipment is not joined). Nothing is read for no ids.
   */
  async openCostClaimsByShipmentIds(companyId: string, shipmentIds: readonly string[]) {
    if (!shipmentIds.length) return [];
    return this.db
      .select({
        shipmentId: shipmentClaimTable.shipmentId,
        createdAt: shipmentClaimTable.createdAt,
        claimAmount: shipmentClaimTable.claimAmount,
        claimCurrency: shipmentClaimTable.claimCurrency,
        supplierInvoiceId: shipmentClaimTable.supplierInvoiceId,
        supplier: shipmentClaimTable.supplier,
        invoiceNumber: shipmentClaimTable.invoiceNumber,
        reason: shipmentClaimTable.reason,
        amount: shipmentClaimTable.amount,
        note: shipmentClaimTable.note,
      })
      .from(shipmentClaimTable)
      .where(
        and(
          eq(shipmentClaimTable.companyId, companyId),
          eq(shipmentClaimTable.kind, "cost"),
          eq(shipmentClaimTable.status, "open"),
          isNull(shipmentClaimTable.deletedAt),
          inArray(shipmentClaimTable.shipmentId, [...shipmentIds]),
        ),
      )
      .orderBy(asc(shipmentClaimTable.createdAt), asc(shipmentClaimTable.id));
  }

  async updateClaim(id: string, shipmentId: string, companyId: string, data: ClaimFields, tx: Writer = db): Promise<ShipmentClaimRecord | null> {
    const [row] = await tx
      .update(shipmentClaimTable)
      .set({ ...data, updatedAt: new Date() })
      .where(claimOf(id, shipmentId, companyId))
      .returning();
    return row ?? null;
  }

  /**
   * The claim deleted (soft: deleted_at set), as it was; null when there was no such live claim. `decisionBy`: the manager
   * deleting it, kept on a claim raised in Trucking (its decision changed: Test Council S7-02).
   */
  async deleteClaim(id: string, shipmentId: string, companyId: string, tx: Writer = db, decisionBy?: string): Promise<ShipmentClaimRecord | null> {
    const t = shipmentClaimTable;
    const [row] = await tx
      .update(t)
      .set({
        deletedAt: new Date(),
        updatedAt: new Date(),
        ...(decisionBy ? { decisionByUserId: sql`CASE WHEN ${t.truckingExceptionId} IS NOT NULL THEN ${decisionBy}::uuid ELSE ${t.decisionByUserId} END` } : {}),
      })
      .where(claimOf(id, shipmentId, companyId))
      .returning();
    return row ?? null;
  }

  /**
   * The job's oldest open cargo claim, read with the job's row locked for the rest of `tx` (Test Council S12-14):
   * two damages on one job recorded in Trucking at the same moment both found no open cargo claim and each
   * opened one. The second waits here for the first to finish and then finds its claim. Null when there is none.
   */
  async openCargoClaimUnderJobLock(companyId: string, shipmentId: string, tx: Tx): Promise<{ id: string } | null> {
    await tx
      .select({ id: shipmentTable.id })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.id, shipmentId), eq(shipmentTable.companyId, companyId)))
      .for("update");
    const [row] = await tx
      .select({ id: shipmentClaimTable.id })
      .from(shipmentClaimTable)
      .where(
        and(
          eq(shipmentClaimTable.companyId, companyId),
          eq(shipmentClaimTable.kind, "cargo"),
          inArray(shipmentClaimTable.status, ["open", "notified", "with_insurer"]),
          isNull(shipmentClaimTable.deletedAt),
          eq(shipmentClaimTable.shipmentId, shipmentId),
        ),
      )
      .orderBy(asc(shipmentClaimTable.createdAt), asc(shipmentClaimTable.id))
      .limit(1);
    return row ?? null;
  }

  /**
   * Keeps the shipment's "Claim" field in step with its claims: Yes while at least one OPEN claim
   * row (step 6: a cargo claim open, notified or with the insurer; a claim on costs open - not one
   * that ever was) has something filled in (a supplier invoice or a claimed amount among them), No
   * otherwise. A row freshly added with "+" is still blank and does not count; neither does an
   * owner alone. A deleted shipment is left as it was deleted. The job is locked for the turn, and
   * the field as it was and is now is answered (the caller writes the change into the job's
   * history); null when the job is not live.
   */
  async syncShipmentFlag(shipmentId: string, companyId: string, tx: Writer = db): Promise<{ before: string; after: string } | null> {
    const live = and(eq(shipmentTable.id, shipmentId), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt));
    const [was] = await tx.select({ claim: shipmentTable.claim }).from(shipmentTable).where(live).for("update");
    if (!was) return null;
    const [now] = await tx
      .update(shipmentTable)
      .set({
        claim: sql`CASE WHEN EXISTS (
          SELECT 1 FROM shipment_claim c
          WHERE c.shipment_id = ${shipmentId}
            AND c.company_id = ${companyId}
            AND c.deleted_at IS NULL
            AND ${OPEN_CLAIM}
            AND (btrim(c.cargo_state || c.note || c.supplier || c.invoice_number || c.reason || c.amount || c.claim_currency) <> ''
              OR c.supplier_invoice_id IS NOT NULL OR c.claim_amount IS NOT NULL)
        ) THEN 'Yes' ELSE 'No' END`,
      })
      .where(live)
      .returning({ claim: shipmentTable.claim });
    return { before: was.claim, after: now?.claim ?? was.claim };
  }
}

export const shipmentClaimRepository = new ShipmentClaimRepository();
