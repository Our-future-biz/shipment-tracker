import { and, desc, eq, gte, inArray, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import { db, type Tx } from "../db/db";
import { truckingExceptionTable, type ClaimTargetKind, type NewTruckingExceptionRecord, type TruckingExceptionRecord } from "../schemas/avizace.schema";
import type { ExceptionKind } from "../interfaces/avizace.interfaces";

const e = truckingExceptionTable;
const MAX_LIST = 500;

export type ExceptionValues = Partial<Omit<NewTruckingExceptionRecord, "id" | "companyId" | "consignmentId" | "version" | "createdAt">>;

/** What must still hold for a guarded exception write. */
export interface ExceptionGuard {
  version?: number;
  /** Still PENDING */
  pending?: boolean;
  /** Not closed */
  open?: boolean;
}

const live = (companyId: string) => [eq(e.companyId, companyId), isNull(e.deletedAt)];

// Delivery exceptions of consignments (Phase 6 A).
class ExceptionRepository {
  async insert(tx: Tx, values: NewTruckingExceptionRecord): Promise<TruckingExceptionRecord> {
    const [row] = await tx.insert(e).values(values).returning();
    return row!;
  }

  /** The job's cargo claim a damage or shortage is on (Owl Council 3, S5), as the job answered; the version is left alone (no user's change). */
  async setJobClaim(companyId: string, id: string, claimId: string, opened: boolean): Promise<void> {
    await db.update(e).set({ jobClaimId: claimId, jobClaimOpened: opened }).where(and(eq(e.companyId, companyId), eq(e.id, id)));
  }

  /** The return of the goods was undone: the failed deliveries that said "back to the sender" have no next step again. */
  async clearReturnStep(tx: Tx, companyId: string, consignmentId: string): Promise<void> {
    await tx
      .update(e)
      .set({ nextStep: null, version: sql`${e.version} + 1` })
      .where(and(...live(companyId), eq(e.consignmentId, consignmentId), isNull(e.closedAt), sql`${e.nextStep} ->> 'step' = 'RETURN'`));
  }

  async find(companyId: string, id: string, reader: Tx | typeof db = db): Promise<TruckingExceptionRecord | null> {
    const [row] = await reader.select().from(e).where(and(...live(companyId), eq(e.id, id)));
    return row ?? null;
  }

  /** The exceptions of consignments, newest first. */
  async forConsignments(companyId: string, consignmentIds: string[], reader: Tx | typeof db = db): Promise<TruckingExceptionRecord[]> {
    if (!consignmentIds.length) return [];
    return reader.select().from(e).where(and(...live(companyId), inArray(e.consignmentId, consignmentIds))).orderBy(desc(e.createdAt));
  }

  /** The exceptions of these consignments not closed (the partial index trucking_exception_open_idx), newest first. */
  async openFor(companyId: string, consignmentIds: string[]): Promise<TruckingExceptionRecord[]> {
    if (!consignmentIds.length) return [];
    return db
      .select()
      .from(e)
      .where(and(...live(companyId), inArray(e.consignmentId, consignmentIds), isNull(e.closedAt)))
      .orderBy(desc(e.createdAt));
  }

  /** How many waiting times were recorded on each consignment, the closed ones too. */
  async waitingCounts(companyId: string, consignmentIds: string[]): Promise<Map<string, number>> {
    if (!consignmentIds.length) return new Map();
    const rows = await db
      .select({ consignmentId: e.consignmentId, n: sql<number>`count(*)::int` })
      .from(e)
      .where(and(...live(companyId), inArray(e.consignmentId, consignmentIds), eq(e.kind, "WAITING_TIME")))
      .groupBy(e.consignmentId);
    return new Map(rows.map((r) => [r.consignmentId, Number(r.n)]));
  }

  /** When each consignment's last redelivery was recorded, the closed ones too: the next step of a failed delivery (Owl Council 4, K15). */
  async redeliveredAt(companyId: string, consignmentIds: string[]): Promise<Map<string, Date>> {
    if (!consignmentIds.length) return new Map();
    const rows = await db
      .select({ consignmentId: e.consignmentId, at: e.createdAt })
      .from(e)
      .where(and(...live(companyId), inArray(e.consignmentId, consignmentIds), eq(e.kind, "REDELIVERY")))
      .orderBy(e.createdAt);
    return new Map(rows.map((r) => [r.consignmentId, r.at]));
  }

  /**
   * The consignments whose damage or shortage is on each of these claims of the jobs. Only of a claim one of them
   * opened: one written by hand, which a damage joined later, can be about any of the job's goods and is left out.
   */
  async consignmentsOfClaims(companyId: string, claimIds: string[]): Promise<Map<string, Set<string>>> {
    if (!claimIds.length) return new Map();
    const rows = await db
      .select({ claimId: e.jobClaimId, consignmentId: e.consignmentId, opened: e.jobClaimOpened })
      .from(e)
      .where(and(...live(companyId), inArray(e.jobClaimId, claimIds)));
    const opened = new Set(rows.flatMap((r) => (r.opened && r.claimId ? [r.claimId] : [])));
    const out = new Map<string, Set<string>>();
    for (const r of rows) if (r.claimId && opened.has(r.claimId)) out.set(r.claimId, (out.get(r.claimId) ?? new Set()).add(r.consignmentId));
    return out;
  }

  /** How many exceptions of each consignment are not closed. */
  async openCounts(companyId: string, consignmentIds: string[], reader: Tx | typeof db = db): Promise<Map<string, number>> {
    if (!consignmentIds.length) return new Map();
    const rows = await reader
      .select({ consignmentId: e.consignmentId, n: sql<number>`count(*)::int` })
      .from(e)
      .where(and(...live(companyId), inArray(e.consignmentId, consignmentIds), isNull(e.closedAt)))
      .groupBy(e.consignmentId);
    return new Map(rows.map((r) => [r.consignmentId, Number(r.n)]));
  }

  /** How many exceptions recorded on each of these legs are not closed (Test Council S6-02: a pick-up run's own exceptions). */
  async openOnLegs(companyId: string, legIds: string[], reader: Tx | typeof db = db): Promise<Map<string, number>> {
    if (!legIds.length) return new Map();
    const rows = await reader
      .select({ legId: e.legId, n: sql<number>`count(*)::int` })
      .from(e)
      .where(and(...live(companyId), inArray(e.legId, legIds), isNull(e.closedAt)))
      .groupBy(e.legId);
    return new Map(rows.flatMap((r) => (r.legId ? [[r.legId, Number(r.n)] as [string, number]] : [])));
  }

  /** The cross-consignment list, newest first (at most 500). */
  async list(companyId: string, f: { open?: boolean; orProposed?: boolean; kind?: ExceptionKind; consignmentId?: string }): Promise<TruckingExceptionRecord[]> {
    const clauses: SQL[] = live(companyId);
    if (f.open === true) clauses.push(f.orProposed ? or(isNull(e.closedAt), isNotNull(e.proposal))! : isNull(e.closedAt));
    if (f.open === false) clauses.push(isNotNull(e.closedAt));
    if (f.kind) clauses.push(eq(e.kind, f.kind));
    if (f.consignmentId) clauses.push(eq(e.consignmentId, f.consignmentId));
    return db.select().from(e).where(and(...clauses)).orderBy(desc(e.createdAt)).limit(MAX_LIST);
  }

  /** What the managers' Money tab looks at: those charged to the customer and not closed, and the hauliers' extras absorbed since `since`. */
  async forMoney(companyId: string, since: Date): Promise<TruckingExceptionRecord[]> {
    const charged = and(eq(e.decision, "CHARGE_CUSTOMER"), isNull(e.closedAt));
    const absorbed = and(eq(e.decision, "ABSORB"), isNotNull(e.haulierExtra), gte(e.decidedAt, since));
    return db.select().from(e).where(and(...live(companyId), or(charged, absorbed)));
  }

  /** Writes `values` when the guard still holds (bumps the version); null when it no longer does. */
  async update(tx: Tx, companyId: string, id: string, values: ExceptionValues, guard: ExceptionGuard = {}): Promise<TruckingExceptionRecord | null> {
    const clauses: SQL[] = [...live(companyId), eq(e.id, id)];
    if (guard.version !== undefined) clauses.push(eq(e.version, guard.version));
    if (guard.pending) clauses.push(eq(e.decision, "PENDING"));
    if (guard.open) clauses.push(isNull(e.closedAt));
    const [row] = await tx
      .update(e)
      .set({ ...values, version: sql`${e.version} + 1`, updatedAt: new Date() })
      .where(and(...clauses))
      .returning();
    return row ?? null;
  }

  /**
   * The CLAIM_HAULIER claims against trips / partner legs (for matching a haulier invoice:
   * expected = the target's cost − the claims), one row per claim.
   */
  async claimsFor(
    companyId: string,
    targetIds: string[],
    reader: Tx | typeof db = db,
  ): Promise<{ targetKind: ClaimTargetKind; targetId: string; amount: number; currency: "CZK" | "EUR"; exceptionId: string; filed: boolean }[]> {
    if (!targetIds.length) return [];
    const rows = await reader
      .select({ targetKind: e.claimTargetKind, targetId: e.claimTargetId, amount: e.amount, currency: e.currency, exceptionId: e.id, filed: e.claimFiled })
      .from(e)
      .where(and(...live(companyId), eq(e.decision, "CLAIM_HAULIER"), inArray(e.claimTargetId, targetIds)));
    return rows.map((r) => ({ targetKind: r.targetKind!, targetId: r.targetId!, amount: r.amount ?? 0, currency: r.currency, exceptionId: r.exceptionId, filed: !!r.filed }));
  }
}

export const exceptionRepository = new ExceptionRepository();
