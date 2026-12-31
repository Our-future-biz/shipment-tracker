import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { db, type Tx } from "../db/db";
import { coLoadingBoxCostChangeTable as changes, coLoadingBoxCostTable as costs, type CoLoadingBoxCostChangeRecord, type CoLoadingBoxCostRecord } from "../schemas/coLoadingBoxCost.schema";
import { coLoadingInvoicesInTable as ticks, type CoLoadingInvoicesInRecord } from "../schemas/coLoadingInvoicesIn.schema";
import { coLoadingSailingTable as sailings } from "../schemas/coLoadingSailing.schema";
import type { BoxCostKind, MoneyIn } from "../interfaces/interfaces";
import { boxCostChanges, boxCostsChangedBy, boxCostsToConfirm, containersToDefault, type BoxCostLineInput } from "../lib/coLoadingBoxCosts";
import { invoicesInNote } from "../lib/coLoadingInvoicesIn";

/** The container's costs were changed by somebody else since the dialog read them: nothing was written. */
export class BoxCostsChangedMeanwhile extends Error {
  constructor(readonly by: string) {
    super("box costs changed meanwhile");
  }
}

const text = (amount: number | null) => (amount === null ? null : amount.toFixed(2));

// The costs of a sailing's boxes and the record of their changes. Every statement names the company.
export const coLoadingBoxCostRepository = {
  async list(sailingId: string, companyId: string): Promise<CoLoadingBoxCostRecord[]> {
    return db
      .select()
      .from(costs)
      .where(and(eq(costs.companyId, companyId), eq(costs.sailingId, sailingId)))
      .orderBy(asc(costs.containerNo), asc(costs.kind));
  },

  /** The costs of several sailings at once: one read whatever their number (the list of sailings). */
  async listOf(sailingIds: string[], companyId: string): Promise<CoLoadingBoxCostRecord[]> {
    if (sailingIds.length === 0) return [];
    return db
      .select()
      .from(costs)
      .where(and(eq(costs.companyId, companyId), inArray(costs.sailingId, sailingIds)));
  },

  /**
   * Writes one container's costs and a record of each line that changed, together or not at all.
   * The sailing's row is locked first, so two saves go one after the other and each record's "old"
   * figure is the one it really replaced. With `expected` (what the dialog showed), a save over
   * costs changed meanwhile throws BoxCostsChangedMeanwhile and writes nothing. `by.id` null: the
   * service's default costs a new sailing starts with, set by nobody (see costedContainers). With
   * `confirm` ("Confirm as they are", Test Council S2-05), a default sent as it is stored is written
   * with the person's name too, and the record says it was confirmed (its old and new figure the same). `reason`:
   * why they change after the sailing left, kept with each changed line; `judge` sees the sailing's stage and what changes
   * under the lock and throws to refuse: nothing is written then. `alongside`: written in the same transaction.
   */
  async save(
    sailingId: string,
    companyId: string,
    containerNo: number,
    next: BoxCostLineInput[],
    expected: BoxCostLineInput[] | null,
    by: { id: string | null; name: string },
    confirm = false,
    reason = "",
    judge?: (stage: string, changed: ReturnType<typeof boxCostChanges>) => void,
    alongside?: (tx: Tx) => Promise<void>,
  ): Promise<void> {
    await db.transaction(async (tx) => {
      const [sailing] = await tx.select({ stage: sailings.stage }).from(sailings).where(and(eq(sailings.id, sailingId), eq(sailings.companyId, companyId))).for("update");
      const stored = (
        await tx
          .select()
          .from(costs)
          .where(and(eq(costs.companyId, companyId), eq(costs.sailingId, sailingId), eq(costs.containerNo, containerNo)))
      ).map((r) => ({ kind: r.kind, amount: r.amount === null ? null : Number(r.amount), currency: r.currency, note: r.note, updatedByName: r.updatedByName, updatedById: r.updatedById }));
      const changedBy = expected ? boxCostsChangedBy(stored, expected) : null;
      if (changedBy !== null) throw new BoxCostsChangedMeanwhile(changedBy);
      const changed = boxCostChanges(stored, next);
      if (sailing) judge?.(sailing.stage, changed);
      await alongside?.(tx);
      // Judged before anything is written: what is confirmed is a default as it stands now, under the lock.
      const confirmed = confirm && by.id ? boxCostsToConfirm(stored, next) : [];
      for (const line of confirmed) {
        await tx
          .update(costs)
          .set({ updatedById: by.id, updatedByName: by.name, updatedAt: sql`now()` })
          .where(and(eq(costs.companyId, companyId), eq(costs.sailingId, sailingId), eq(costs.containerNo, containerNo), eq(costs.kind, line.kind)));
        await tx.insert(changes).values({
          companyId,
          sailingId,
          containerNo,
          kind: line.kind,
          oldAmount: text(line.amount),
          oldCurrency: line.currency,
          oldNote: line.note,
          newAmount: text(line.amount),
          newCurrency: line.currency,
          newNote: line.note,
          changedById: by.id,
          changedByName: by.name,
        });
      }
      for (const { old, next } of changed) {
        await tx
          .insert(costs)
          .values({ companyId, sailingId, containerNo, kind: next.kind, amount: text(next.amount), currency: next.currency, note: next.note, updatedById: by.id, updatedByName: by.name })
          .onConflictDoUpdate({
            target: [costs.companyId, costs.sailingId, costs.containerNo, costs.kind],
            set: { amount: text(next.amount), currency: next.currency, note: next.note, updatedById: by.id, updatedByName: by.name, updatedAt: sql`now()` },
          });
        await tx.insert(changes).values({
          companyId,
          sailingId,
          containerNo,
          kind: next.kind,
          oldAmount: text(old?.amount ?? null),
          oldCurrency: old?.currency ?? "",
          oldNote: old?.note ?? "",
          newAmount: text(next.amount),
          newCurrency: next.currency,
          newNote: next.note,
          reason,
          changedById: by.id,
          changedByName: by.name,
        });
      }
    });
  },

  /**
   * Keeps that a manager checked the box costs for this departure date and left them, under the sailing's lock a move of
   * the date takes too. "moved": the date is another one by now, nothing is kept. One checked since the date last
   * changed is not kept twice.
   */
  async setChecked(sailingId: string, companyId: string, departureDate: string | null, by: { id: string; name: string }): Promise<"done" | "moved" | "gone"> {
    return db.transaction(async (tx) => {
      const [sailing] = await tx
        .select({ departureDate: sailings.departureDate })
        .from(sailings)
        .where(and(eq(sailings.id, sailingId), eq(sailings.companyId, companyId), isNull(sailings.deletedAt)))
        .for("update");
      if (!sailing) return "gone";
      if (sailing.departureDate !== departureDate) return "moved";
      const [last] = await tx
        .select({ kind: changes.kind })
        .from(changes)
        .where(and(eq(changes.companyId, companyId), eq(changes.sailingId, sailingId), eq(changes.containerNo, 0), inArray(changes.kind, ["departure", "costs_checked"])))
        .orderBy(desc(changes.changedAt))
        .limit(1);
      if (last?.kind !== "costs_checked") await tx.insert(changes).values({ companyId, sailingId, containerNo: 0, kind: "costs_checked", newNote: departureDate ?? "", changedById: by.id, changedByName: by.name });
      return "done";
    });
  },

  /**
   * Gives containers just added to the sailing the service's default costs (`lines`), each with its record of change, set
   * by nobody (`by`, see costedContainers). In the transaction that holds the sailing's lock (setDetailsRecorded).
   */
  async addDefaults(tx: Tx, sailingId: string, companyId: string, was: number, now: number, hasLeft: boolean, lines: readonly BoxCostLineInput[], by: { id: null; name: string }): Promise<void> {
    if (lines.length === 0 || now <= was) return;
    const stored = await tx
      .selectDistinct({ containerNo: costs.containerNo })
      .from(costs)
      .where(and(eq(costs.companyId, companyId), eq(costs.sailingId, sailingId)));
    const added = containersToDefault(was, now, stored.map((r) => r.containerNo), hasLeft).flatMap((containerNo) => lines.map((l) => ({ ...l, containerNo })));
    if (added.length === 0) return;
    await tx.insert(costs).values(added.map((l) => ({ companyId, sailingId, containerNo: l.containerNo, kind: l.kind, amount: text(l.amount), currency: l.currency, note: l.note, updatedById: by.id, updatedByName: by.name })));
    await tx.insert(changes).values(added.map((l) => ({ companyId, sailingId, containerNo: l.containerNo, kind: l.kind, newAmount: text(l.amount), newCurrency: l.currency, newNote: l.note, changedById: by.id, changedByName: by.name })));
  },

  // A change of the sailing itself that moves its box costs (its number of containers, its departure
  // date) goes into the same record, written with the change: coLoadingSailing.repository setDetailsRecorded.

  /**
   * The containers of a sailing that have a cost a person set: an amount, saved by someone. They
   * decide who may change the container type, the number of containers and the departure date
   * (Council Review 7, K13), and keep the sailing from being removed (D4). A service's default
   * costs, written when the sailing was made and not changed since, are set by nobody (Council
   * Outlay 14, B4): money all the same on Earnings, but they lock nothing. `tx`: read in the
   * transaction that holds the sailing's lock.
   */
  async costedContainers(sailingId: string, companyId: string, tx: Tx | typeof db = db): Promise<number[]> {
    const rows = await tx
      .selectDistinct({ containerNo: costs.containerNo })
      .from(costs)
      .where(and(eq(costs.companyId, companyId), eq(costs.sailingId, sailingId), isNotNull(costs.amount), isNotNull(costs.updatedById)))
      .orderBy(asc(costs.containerNo));
    return rows.map((r) => r.containerNo);
  },

  /** The record of changes, the last one first. */
  async changes(sailingId: string, companyId: string): Promise<CoLoadingBoxCostChangeRecord[]> {
    return db
      .select()
      .from(changes)
      .where(and(eq(changes.companyId, companyId), eq(changes.sailingId, sailingId)))
      .orderBy(desc(changes.changedAt), asc(changes.containerNo), asc(changes.kind))
      .limit(500);
  },

  // A manager's "All invoices are in" of a box cost (Review 2 money M2, the owner's answer "Yes, add the tick").

  /** The live "All invoices are in" ticks of these sailings, the oldest first: one read whatever their number. */
  async invoicesInOf(sailingIds: string[], companyId: string): Promise<CoLoadingInvoicesInRecord[]> {
    if (sailingIds.length === 0) return [];
    return db
      .select()
      .from(ticks)
      .where(and(eq(ticks.companyId, companyId), inArray(ticks.sailingId, sailingIds), isNull(ticks.deletedAt)))
      .orderBy(asc(ticks.confirmedAt), asc(ticks.id));
  },

  /**
   * Marks these ticks as lapsed for good: their invoices are no longer what they were ticked with (owner's decision,
   * 29 Dec 2026). One lapsed, taken back or replaced meanwhile stays as it is.
   */
  async lapseInvoicesIn(ids: string[], companyId: string): Promise<void> {
    if (ids.length === 0) return;
    await db
      .update(ticks)
      .set({ lapsedAt: sql`now()`, updatedAt: sql`now()` })
      .where(and(eq(ticks.companyId, companyId), inArray(ticks.id, ids), isNull(ticks.lapsedAt), isNull(ticks.deletedAt)));
  },

  /**
   * Ticks one box cost's "All invoices are in" with what its invoices come to (`invoiced`), or takes it
   * back (`invoiced` null: the live tick is soft-deleted), and records it in the sailing's changes -
   * together, under the sailing's lock, so two managers go one after the other. `judge` sees the cost's
   * live tick as it is under the lock and throws to refuse: nothing is written then. A new tick replaces
   * a live one (whose invoices have changed since). False when the sailing is not found.
   */
  async setInvoicesIn(
    sailingId: string,
    companyId: string,
    kind: BoxCostKind,
    invoiced: MoneyIn[] | null,
    by: { id: string; name: string },
    judge: (live: CoLoadingInvoicesInRecord | null) => void,
  ): Promise<boolean> {
    return db.transaction(async (tx) => {
      const [sailing] = await tx
        .select({ id: sailings.id })
        .from(sailings)
        .where(and(eq(sailings.id, sailingId), eq(sailings.companyId, companyId), isNull(sailings.deletedAt)))
        .for("update");
      if (!sailing) return false;
      const [live] = await tx
        .select()
        .from(ticks)
        .where(and(eq(ticks.companyId, companyId), eq(ticks.sailingId, sailingId), eq(ticks.costKind, kind), isNull(ticks.deletedAt)))
        .limit(1);
      judge(live ?? null);
      if (live) await tx.update(ticks).set({ deletedAt: sql`now()`, updatedAt: sql`now()` }).where(and(eq(ticks.companyId, companyId), eq(ticks.id, live.id)));
      if (invoiced) await tx.insert(ticks).values({ companyId, sailingId, costKind: kind, invoiced, confirmedById: by.id, confirmedByName: by.name });
      await tx.insert(changes).values({
        companyId,
        sailingId,
        containerNo: 0,
        kind: "invoices_in",
        oldNote: live ? invoicesInNote(kind, live.invoiced) : "",
        newNote: invoiced ? invoicesInNote(kind, invoiced) : "",
        changedById: by.id,
        changedByName: by.name,
      });
      return true;
    });
  },
};
