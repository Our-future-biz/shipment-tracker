import { APIError, ErrCode } from "encore.dev/api";
import { sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { db } from "../db/db";
import { gateMovementRepository, hasStamp, type GateMovementRow } from "../repositories/gateMovement.repository";
import { shipmentOutboxRepository } from "../repositories/shipmentOutbox.repository";
import { warehouseTaskRepository } from "../repositories/warehouseTask.repository";
import { gateMovementTable, type GateEvent } from "../schemas/gateMovement.schema";
import { gateMovementService, type StampKind } from "./gateMovement.service";
import { deliverDue } from "./shipmentOutbox.service";
import { isManager, userName } from "./users";
import { houseContexts, isExportContainer, lockHouse, releaseHousesForArchive } from "./houses";
import type { Tx } from "../repositories/warehouseSection.repository";
import { syncStockForMovement } from "./warehouseStockSync";
import { dockSlotRepository } from "../repositories/warehouseRecords.repository";
import { gateExceptionRepository } from "../repositories/gateException.repository";
import { reopenAfterRestoreInTx, resolveReceiptShortInTx } from "./gateException.service";
import { deliverGateEvents, enqueueGateEvents } from "./gateEvents.service";
import { gateInLabel, publishedSteps, voidedSteps } from "./gateEvents";
import type { GateMovementRecord, GateTransportLeg } from "../schemas/gateMovement.schema";
import { CORRECTION_DISMISSED_EVENT, FLOOR_WRITE_LOST_EVENT, correctionNeeded } from "./correction";
import { mayNeedCorrectingDetail } from "./voidNotice";
import { takeBackQueued } from "./voidTakeBack";
import { carriedDayKeptEvent, gateInCarriedOver } from "./carriedGateIn";
import { queueTakeBack, voidedDayOnShipment } from "./voidTakeBack.service";
import { TYPED_DAY_STAMP } from "./positionReceipt";
import { RELEASE_TIME_EVENT, releaseDayGoesToShipment, releaseTimeRefusal } from "./releaseTime";
import { pragueDate } from "./storage";

// Manager actions on gate records — voiding a wrong stamp, archiving a stamped record and
// restoring an archived one — and removing a position with its gate records. Every one needs a
// reason and is logged on the record. The endpoints check the role too (requireRole).

export const STAMP_KINDS: StampKind[] = ["gateIn", "gateOut", "impRelease", "expDraft", "expReceipt"];
const STAMP_LABEL: Record<StampKind, string> = {
  gateIn: "Gate-in",
  gateOut: "Gate-out",
  impRelease: "WH release",
  expDraft: "WH draft receipt",
  expReceipt: "WH receipt",
};
// The stamp's name on this record: an outbound gate-in is the pick-up truck coming in (gateInLabel).
const stampLabel = (m: { visit: string; transportLegs?: GateTransportLeg[] | null }, kind: StampKind) => (kind === "gateIn" ? gateInLabel(m) : STAMP_LABEL[kind]);
const MANAGERS_ONLY = "Only a manager can do this";
// A shipment deleted in Shipments (retireForDeletedShipment): who and why, as logged.
export const SHIPMENT_DELETED_REASON = "Shipment deleted in Shipments";
export const SHIPMENT_DELETED_EVENT = "shipmentDeleted";
const SYSTEM_ACTOR = "System";
const SYSTEM_ROLE = "system";
const MAX_REASON = 500;
const t = gateMovementTable;

const stampText = (d: Date) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Prague", dateStyle: "short", timeStyle: "short" }).format(d);

function needReason(reason: string | undefined, what: string): string {
  const r = (reason ?? "").trim();
  if (!r) throw APIError.invalidArgument(`A reason is required to ${what}`);
  if (r.length > MAX_REASON) throw APIError.invalidArgument(`The reason is too long (at most ${MAX_REASON} characters)`);
  return r;
}

function needManager(role: string) {
  if (!isManager(role)) throw APIError.permissionDenied(MANAGERS_ONLY);
}

const sameTime = (a: Date | null, b: Date | null) => !!a && !!b && a.getTime() === b.getTime();

// Why a stamp cannot be voided as the record is now; null when it can. Later steps go first:
// a receipt before its draft, everything after the gate-in before the gate-in, an outgoing
// gate-out before its WH release. A gate-out stamped together with the WH release is voided
// with the release, never on its own.
export function voidBlocked(m: Pick<GateMovementRow, StampKind> & { visit?: string; leftAt?: Date | null }, kind: StampKind): string | null {
  if (!m[kind]) return `${STAMP_LABEL[kind]} is not stamped`;
  // Cargo that left stuffed in a container: its arrival stays until the container's gate-out is voided.
  if (m.leftAt && (kind === "gateIn" || kind === "expDraft" || kind === "expReceipt")) {
    return "This cargo left in a container — void the container's gate-out first";
  }
  switch (kind) {
    case "gateOut":
      return sameTime(m.gateOut, m.impRelease) ? "The gate-out was stamped with the WH release — void the WH release instead" : null;
    case "impRelease":
      return m.visit === "výdej" && m.gateOut && !sameTime(m.gateOut, m.impRelease) ? "Void the gate-out first" : null;
    case "gateIn":
      if (m.expReceipt || m.expDraft) return "Void the WH receipt and the draft receipt first";
      if (m.impRelease) return "Void the WH release first";
      if (m.gateOut) return "Void the gate-out first";
      return null;
    case "expDraft":
      return m.expReceipt ? "Void the WH receipt first" : null;
    default:
      return null;
  }
}

// Status after the stamps in `after`: a refusal stays; otherwise it follows the stamps - and cargo
// received at its receipt or its stripping tally (`receivedAt`), or with a "Received in warehouse" day
// typed on the record (`loadInDate`, as a typed day sets it In Warehouse), is in the warehouse whatever
// truck stamp is voided: voiding the pick-up truck's gate-in of received cargo left it "Expected".
export function statusAfterVoid(
  status: string,
  after: Pick<GateMovementRow, StampKind> & { leftAt?: Date | null; receivedAt?: Date | null; loadInDate?: string },
): string {
  if (status === "Refused") return status;
  if (after.impRelease || after.leftAt) return "Released";
  if (after.gateIn || after.expDraft || after.expReceipt || after.receivedAt || /^\d{4}-\d{2}-\d{2}$/.test(after.loadInDate ?? "")) return "In Warehouse";
  return "Expected";
}

// The column holds exactly `v` (as read), so nothing stamped or voided it meanwhile.
const sameStamp = (col: AnyPgColumn, v: Date | null) =>
  v ? sql`date_trunc('milliseconds', ${col}) = ${v.toISOString()}::timestamptz` : sql`${col} IS NULL`;

/**
 * A stamped record leaves the Gate Log (archived, or removed with its position): every step its
 * stamps published on warehouse-gate-stamped is taken back with a "voided" event, in the caller's
 * transaction (the event outbox; published after the commit). Returns how many were written.
 */
async function takeBackPublished(
  tx: Tx,
  r: GateMovementRecord,
  link: { positionRef: string | null; shipmentId: string | null },
  companyId: string,
  userId: string,
  role: string,
): Promise<number> {
  const steps = publishedSteps(r);
  if (!steps.gateIn && !steps.gateOut) return 0;
  return enqueueGateEvents(
    tx,
    {
      companyId,
      movementId: r.id,
      positionId: link.positionRef ? r.warehouseTaskId : null,
      wczRef: link.positionRef ?? "",
      shipmentId: link.shipmentId,
      userId,
      stampKind: "archived",
      at: new Date(),
      voided: steps,
    },
    role,
  );
}

class GateAdminService {
  // Voids a wrong stamp (manager, with reason): the stamp column is cleared and the status
  // follows the stamps that remain. Voiding the WH release also clears the gate-out it stamped.
  // What the stamp still owed the shipment is cancelled; a shipment already updated from it is
  // NOT changed back — the record logs that the shipment may need correcting, naming a release on
  // prepayment recorded on it from the stamp (it stays in the shipment's history).
  async voidStamp(id: string, companyId: string, userId: string, role: string, kind: StampKind, reason: string) {
    needManager(role);
    if (!STAMP_KINDS.includes(kind)) throw APIError.invalidArgument(`Unknown stamp "${kind}"`);
    const why = needReason(reason, "void a stamp");
    const m = await gateMovementRepository.findById(id, companyId);
    if (!m) throw APIError.notFound("Gate movement not found");
    const blocked = voidBlocked(m, kind);
    if (blocked) throw APIError.failedPrecondition(blocked);
    // A stuffed house keeps its receipt: it is taken out of the container first.
    const stuffedHouse = async (tx?: Tx) => {
      const house = (await houseContexts([m.id], companyId, tx)).get(m.id);
      if (house && isExportContainer(house.container) && house.link.stuffedAt && (kind === "gateIn" || kind === "expDraft" || kind === "expReceipt")) {
        throw APIError.failedPrecondition(`Stuffed in container ${house.container.number} — remove it from the container first`);
      }
    };
    await stuffedHouse();

    const cleared: StampKind[] = [kind];
    if (kind === "impRelease" && sameTime(m.gateOut, m.impRelease)) cleared.push("gateOut");
    const after = { gateIn: m.gateIn, gateOut: m.gateOut, impRelease: m.impRelease, expDraft: m.expDraft, expReceipt: m.expReceipt, leftAt: m.leftAt, receivedAt: m.receivedAt, loadInDate: m.loadInDate };
    for (const c of cleared) after[c] = null;
    const status = statusAfterVoid(m.status, after);

    const now = new Date();
    const at = now.toISOString();
    const by = await userName(userId);
    const lastBy = (k: StampKind) => [...m.events].reverse().find((e) => e.kind === k)?.by;
    // A gate-out stamped with the WH release writes no event of its own: whoever released stamped it (WC-0394).
    const stampedBy = (k: StampKind) => lastBy(k) || (k !== kind ? lastBy(kind) : undefined) || "—";
    const events: GateEvent[] = cleared.map((k) => ({
      kind: "stampVoided",
      label: `${stampLabel(m, k)} voided`,
      at,
      by,
      detail: `${why} · was ${stampText(m[k]!)} by ${stampedBy(k)}${k !== kind ? ` · stamped with the ${stampLabel(m, kind)}` : ""}`,
    }));
    // Stamps that wrote (or would write) to the linked shipment.
    // (An outgoing gate-out stamped together with the WH release wrote nothing of its own.)
    const releasedTogether = sameTime(m.gateOut, m.impRelease);
    const writesBack = (k: StampKind) =>
      k === "gateIn" ? m.visit !== "výdej" : k === "impRelease" || (k === "gateOut" && m.visit === "výdej" && !releasedTogether);
    // Records stamped before the outbox existed wrote to the shipment directly and have no rows.
    const noOutboxYet = !!m.shipmentId && !(await shipmentOutboxRepository.forMovement(m.id, companyId)).length;
    const what = cleared.some((k) => k === "gateIn") ? "warehouse received date" : "warehouse released date";

    let mayNeedCorrecting = false;
    let notice = "";
    let published = 0;
    let takesBack = false;
    const onShipment = !!m.shipmentId;
    await db.transaction(async (tx) => {
      // Again under the locks (container, then position): a stuffed mark under way is seen.
      if (kind === "gateIn" || kind === "expDraft" || kind === "expReceipt") {
        await lockHouse(tx, m.id, companyId);
        await stuffedHouse(tx);
      }
      const owed = m.shipmentId ? await shipmentOutboxRepository.cancelForStamps(tx, m.id, companyId, cleared) : [];
      // A pending row still held by a delivery run is being sent right now: it may reach the
      // shipment although it is cancelled here (the delivery then logs it as well).
      const inFlight = (r: (typeof owed)[number]) => r.status === "pending" && !!r.lockedUntil && r.lockedUntil.getTime() > Date.now();
      const cancelled = owed.filter((r) => (r.status === "pending" && !inFlight(r)) || r.status === "failed");
      // The override of a release on prepayment (or its "Prepayment not checked" line) is told apart from the day:
      // it reached the shipment's history and Tracking tab, and a void takes neither back.
      const sentNotes = owed.filter((r) => r.kind === "override" && r.status === "sent");
      // Its date reached the shipment: a date row sent - not one whose day Shipments kept (a day set there stayed and
      // only the plate went, shipmentOutbox markDayKept), nor a plate alone. Only then is the day the gate's to name
      // (review: else the record bids a day set in Shipments be corrected); a plate that went alone is named as such.
      // (Nor a row an earlier void of this step already took back - review, Minor 7: a second void read it as
      // sent and bid the day be corrected in Shipments.)
      const sent = owed.some((r) => (r.kind === "received" || r.kind === "released") && r.status === "sent" && r.payload.dayKept !== "true" && r.payload.takenBack !== "true");
      const sending = !sent && owed.some(inFlight);
      const plateOnly = !sent && !sending && owed.some((r) => r.status === "sent" && (r.kind === "plate" || (r.kind === "released" && !!r.payload.plateNumber)));
      // Stamps from before the outbox wrote to the shipment directly: no row, but it was sent. Not a gate-in only
      // carried over from Shipments: it has no row because it wrote nothing - the day was set there (WHC-2479).
      const carried = !!m.shipmentId && gateInCarriedOver(kind, m);
      const legacy = noOutboxYet && !carried && cleared.some(writesBack);
      if (carried && m.gateIn) events.push(carriedDayKeptEvent(pragueDate(m.gateIn), at, by));
      if (cancelled.length) {
        events.push({ kind: "shipmentUpdateCancelled", label: "Shipment update cancelled — the stamp was voided", at, by, detail: what });
      }
      // The day this stamp wrote to the shipment is taken back by the gate itself (Test Council S3-04: "correct it
      // in Shipments" is refused there for every person) - voidTakeBack.
      const take = await queueTakeBack(tx, m, owed, { userId, role });
      if (take) takesBack = true;
      // A day only maybe on the shipment (its row was tried, never settled as sent) is asked for quietly.
      if (take && !take.maybe) {
        const queued = takeBackQueued(take, "this stamp", at, by);
        events.push(queued.event);
        mayNeedCorrecting = true;
        notice = queued.notice;
      }
      const correcting = mayNeedCorrectingDetail(plateOnly ? "plate number" : what, {
        dateSet: (sent && !take) || plateOnly || legacy,
        sending,
        takesBack: onShipment,
        notes: sentNotes.map((r) => r.payload),
      });
      if (correcting) {
        mayNeedCorrecting = true;
        notice = take && !take.maybe ? `${notice} ${correcting.notice}` : correcting.notice;
        // A day only on its way is taken back when it lands (shipmentOutbox.service): nothing is left for a person
        // to correct, so the record gets no "may need correcting" with its Dismiss.
        const onlyOnItsWay = onShipment && sending && !plateOnly && !legacy && !sentNotes.length;
        events.push(
          onlyOnItsWay
            ? { kind: "shipmentDayTakeBack", label: `Shipment's ${what} is taken back`, at, by, detail: correcting.detail }
            : { kind: "shipmentMayNeedCorrecting", label: "Shipment may need correcting", at, by, detail: correcting.detail },
        );
      }
      const set: Record<string, unknown> = { status, updatedBy: by };
      for (const c of cleared) set[c] = null;
      // Who took the cargo goes with the release it was given at (Owl Council 2, C12): kept in the history, off the record.
      if (kind === "impRelease") set.handover = null;
      const row = await gateMovementRepository.conditionalUpdate(
        id,
        companyId,
        set,
        events,
        sql`${t.status} = ${m.status} AND ${sameStamp(t.gateIn, m.gateIn)} AND ${sameStamp(t.gateOut, m.gateOut)}
          AND ${sameStamp(t.impRelease, m.impRelease)} AND ${sameStamp(t.expDraft, m.expDraft)} AND ${sameStamp(t.expReceipt, m.expReceipt)}
          AND ${sameStamp(t.leftAt, m.leftAt)}`,
        tx,
      );
      if (!row) throw APIError.aborted("The record changed meanwhile — reload and try again");
      // A voided step is told on the warehouse-gate-stamped topic ("voided"), after the commit
      // through the event outbox, as the stamp itself was — built from what the stamp published
      // (gateEvents.voidedSteps), not from the columns cleared: a voided WH release always takes
      // back its gateOut, also when an export truck's own gate-out stays stamped.
      published = await enqueueGateEvents(
        tx,
        {
          companyId,
          movementId: id,
          positionId: m.positionRef ? m.warehouseTaskId : null,
          wczRef: m.positionRef ?? "",
          shipmentId: m.shipmentId,
          userId,
          stampKind: kind,
          at: now,
          voided: voidedSteps(m, kind),
        },
        role,
      );
      // The Short a WH receipt opened by itself goes with the receipt (Test Council S3-Q1); other exceptions stay.
      if (kind === "expReceipt" && m.expReceipt) await resolveReceiptShortInTx(tx, id, companyId, by, m.expReceipt, `WH receipt voided: ${why}`);
      // Stock on Hand / Bonded Register follow the gate record (a voided receipt voids the line).
      await syncStockForMovement(tx, companyId, id, { by, why: `${stampLabel(m, kind)} voided: ${why}` });
    });
    if (published) await deliverGateEvents(id);
    // The day goes back at once; what fails is retried by the outbox and shown on the record.
    if (takesBack) await deliverDue(id).catch(() => undefined);
    return {
      movement: await gateMovementService.get(id, companyId),
      notice: mayNeedCorrecting ? notice : "",
    };
  }

  // Archives a gate record (manager, with reason): it leaves the Gate Log but is kept, with who
  // and why, and can be restored. Its position is not touched. Every step its stamps told Trucking
  // (arrival, departure) is taken back ("voided"), as a void would.
  async archive(id: string, companyId: string, userId: string, role: string, reason: string) {
    needManager(role);
    const why = needReason(reason, "archive a record");
    const by = await userName(userId);
    const m = await gateMovementRepository.findById(id, companyId);
    let published = 0;
    const row = await db.transaction(async (tx) => {
      await releaseHousesForArchive(tx, [id], companyId, by, `the position was archived: ${why}`);
      const archived = await gateMovementRepository.archive(id, companyId, by, why, { kind: "archived", label: "Archived", at: new Date().toISOString(), by, detail: why }, undefined, tx);
      if (archived) {
        await syncStockForMovement(tx, companyId, id, { by, why: `position archived: ${why}` });
        if (m) published = await takeBackPublished(tx, archived, { positionRef: m.positionRef, shipmentId: m.shipmentId }, companyId, userId, role);
        // Its dock slots stop holding the door (booked ones cancelled, one in progress completed), its open exceptions are closed (as when a position is removed).
        await dockSlotRepository.cancelForMovements(tx, [id], companyId, `gate record archived: ${why}`);
        await gateExceptionRepository.closeForMovements(tx, [id], companyId, by, `Closed: the gate record was archived — ${why}`);
      }
      return archived;
    });
    if (!row) throw APIError.notFound("Gate movement not found");
    if (published) await deliverGateEvents(id);
    return gateMovementService.get(id, companyId);
  }

  // Brings an archived record back (manager, with reason). A position removed with it comes
  // back too — unless its shipment is in the warehouse again, or its reference is in use — and
  // so do the position's other gate records archived when it was removed (not those a manager
  // archived on their own before).
  async restore(id: string, companyId: string, userId: string, role: string, reason: string) {
    needManager(role);
    const why = needReason(reason, "restore a record");
    const m = await gateMovementRepository.findByIdAny(id, companyId);
    if (!m) throw APIError.notFound("Gate movement not found");
    if (!m.deletedAt) throw APIError.failedPrecondition("This record is not archived");
    const archivedAt = m.deletedAt;
    const by = await userName(userId);
    await db.transaction(async (tx) => {
      let withTask = "";
      const task = m.warehouseTaskId ? await warehouseTaskRepository.findAny(m.warehouseTaskId, companyId, tx) : null;
      if (task?.deletedAt) {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`warehouse_ref:${companyId}`}))`);
        const again = task.shipmentId ? await warehouseTaskRepository.findLiveForShipment(companyId, task.shipmentId, tx) : null;
        if (again) throw APIError.failedPrecondition(`The shipment is in the warehouse again under ${again.taskId} — this record cannot be restored`);
        const sameRef = await warehouseTaskRepository.findLiveByRef(companyId, task.taskId, tx);
        if (sameRef) throw APIError.failedPrecondition(`Reference ${task.taskId} is in use again — this record cannot be restored`);
        await warehouseTaskRepository.undelete(tx, task.id, companyId);
        withTask = ` with its position ${task.taskId}`;
      }
      const at = new Date().toISOString();
      const row = await gateMovementRepository.restore(tx, id, companyId, { kind: "restored", label: `Restored${withTask}`, at, by, detail: why });
      if (!row) throw APIError.failedPrecondition("This record is not archived");
      if (task?.deletedAt) {
        await gateMovementRepository.restoreArchivedWithTask(tx, task.id, companyId, task.deletedAt, {
          kind: "restored",
          label: `Restored with its position ${task.taskId}`,
          at,
          by,
          detail: why,
        });
      }
      // Stock lines closed by the archive open again (each restored gate record).
      const restoredRows = task?.deletedAt ? await gateMovementRepository.liveForTaskLocked(tx, task.id, companyId) : [];
      const restoredIds = restoredRows.map((r) => r.id);
      for (const rid of new Set([id, ...restoredIds])) await syncStockForMovement(tx, companyId, rid, { by, why: `restored: ${why}` });
      // The exceptions the archive closed are open again, and "No open exceptions" follows what is open (owner
      // decision D5): it stayed Blocked with nothing left to resolve. The position's other records came back with
      // its removal, so theirs were closed from the removal on.
      await reopenAfterRestoreInTx(tx, row, companyId, archivedAt, by);
      for (const r of restoredRows) {
        if (r.id !== id) await reopenAfterRestoreInTx(tx, r, companyId, task!.deletedAt!, by);
      }
    });
    return gateMovementService.get(id, companyId);
  }

  // Removes a position from the warehouse with its gate records (archived, not erased), in one
  // transaction. A position whose gate record has a stamp is removed only by a manager with a
  // reason; any user may remove one the gate never stamped.
  // (`actor`: the name logged instead of the user's — the system's own removals.)
  async removePosition(taskId: string, companyId: string, userId: string, role: string, reason?: string, actor?: string) {
    const task = await gateMovementRepository.findTask(taskId, companyId);
    if (!task) throw APIError.notFound("Warehouse position not found");
    const by = actor ?? (await userName(userId));
    const why = (reason ?? "").trim();
    const published: string[] = [];
    const takingBack: string[] = [];
    await db.transaction(async (tx) => {
      // The containers' houses first (containers are locked before positions), then the records.
      const liveIds = (await gateMovementRepository.liveForTaskLocked(tx, taskId, companyId, false)).map((r) => r.id);
      // Held by a container, the system's own removal is refused as over a stamp: the position is kept, not tried again.
      await releaseHousesForArchive(
        tx, liveIds, companyId, by, `the position ${task.taskId} was removed`,
        role === SYSTEM_ROLE ? (msg) => APIError.permissionDenied(msg) : undefined,
      );
      const rows = await gateMovementRepository.liveForTaskLocked(tx, taskId, companyId);
      if (rows.some(hasStamp)) {
        if (!isManager(role)) {
          throw APIError.permissionDenied(`${task.taskId}: its gate record has stamps — only a manager can remove it, with a reason`);
        }
        needReason(why, `remove ${task.taskId} (its gate record has stamps)`);
      }
      if (why.length > MAX_REASON) throw APIError.invalidArgument(`The reason is too long (at most ${MAX_REASON} characters)`);
      const removed = await warehouseTaskRepository.softDelete(taskId, companyId, tx);
      if (!removed) throw APIError.notFound("Warehouse position not found");
      const archiveReason = why || "Removed with its position";
      const at = new Date().toISOString();
      await gateMovementRepository.archiveForTask(tx, taskId, companyId, by, archiveReason, {
        kind: "archived",
        label: `Archived with its position ${task.taskId}`,
        at,
        by,
        detail: archiveReason,
      });
      for (const r of rows) await syncStockForMovement(tx, companyId, r.id, { by, why: `position removed: ${archiveReason}` });
      // A typed "Received in warehouse" day of a record with no gate stamp went to the shipment as its received day: it
      // goes with the record, as when the day is cleared (gateMovementService.update) - still owed, cancelled; sent,
      // taken back. A stamped record's days stay on the shipment, as an archive leaves them; and a shipment deleted in
      // Shipments (the system's removal) is owed nothing (retireForDeletedShipment cancels it all).
      if (task.shipmentId && role !== SYSTEM_ROLE) {
        for (const r of rows.filter((x) => !hasStamp(x))) {
          const m = { companyId, id: r.id, shipmentId: task.shipmentId };
          const owed = await shipmentOutboxRepository.cancelForStamps(tx, r.id, companyId, [TYPED_DAY_STAMP]);
          const day = await voidedDayOnShipment(tx, m, owed, { userId, role }, "received", "the typed Received in warehouse date", at, by, "", "removed");
          if (day.events.length) await gateMovementRepository.appendEvents(r.id, companyId, day.events, tx);
          if (day.takesBack) takingBack.push(r.id);
        }
      }
      // What the stamps told Trucking is taken back, as a void would (a stamped position is
      // removed only by a manager).
      for (const r of rows) {
        if (await takeBackPublished(tx, r, { positionRef: task.taskId, shipmentId: task.shipmentId ?? null }, companyId, userId, role)) published.push(r.id);
      }
      // Its dock slots stop holding the door (booked ones cancelled, one in progress completed); its open exceptions are closed.
      const ids = rows.map((r) => r.id);
      await dockSlotRepository.cancelForMovements(tx, ids, companyId, `position ${task.taskId} removed`);
      await gateExceptionRepository.closeForMovements(tx, ids, companyId, by, `Closed: position ${task.taskId} removed — ${archiveReason}`);
    });
    for (const id of published) await deliverGateEvents(id);
    // The days go back at once; what fails is retried by the outbox and shown on the record.
    for (const id of takingBack) await deliverDue(id);
  }

  // A shipment deleted in Shipments (warehouseService.retireShipment; runs as the system, safe to
  // run again). Each of its live positions the gate never stamped is removed through
  // removePosition, its gate records archived with SHIPMENT_DELETED_REASON. A stamped one —
  // cargo that was physically handled — is kept: the system is no manager, so removePosition
  // refuses it, and its live gate records get one "Shipment deleted" event instead. So is one
  // tallied (also as not arrived) or stuffed in a container that has not gone out. The
  // updates the gate still owes the deleted shipment (pending or failed) are cancelled.
  // Both lists carry position ids (warehouse_task.id).
  async retireForDeletedShipment(shipmentId: string, companyId: string): Promise<{ removed: string[]; kept: string[] }> {
    const removed: string[] = [];
    const kept: string[] = [];
    for (const task of await warehouseTaskRepository.listByShipmentId(shipmentId, companyId)) {
      try {
        await this.removePosition(task.id, companyId, "", SYSTEM_ROLE, SHIPMENT_DELETED_REASON, SYSTEM_ACTOR);
        removed.push(task.id);
      } catch (err) {
        // Stamped, or held by a container: kept. Gone meanwhile (a second delivery of the event): nothing to do.
        if (err instanceof APIError && err.code === ErrCode.PermissionDenied) kept.push(task.id);
        else if (!(err instanceof APIError && err.code === ErrCode.NotFound)) throw err;
      }
    }
    await db.transaction(async (tx) => {
      await shipmentOutboxRepository.cancelForShipment(tx, shipmentId, companyId, "shipment deleted in Shipments");
      const at = new Date().toISOString();
      for (const taskId of kept) {
        for (const r of await gateMovementRepository.liveForTaskLocked(tx, taskId, companyId)) {
          if (r.events.some((e) => e.kind === SHIPMENT_DELETED_EVENT)) continue;
          await gateMovementRepository.appendEvents(
            r.id,
            companyId,
            [
              {
                kind: SHIPMENT_DELETED_EVENT,
                label: `Shipment deleted in Shipments — position kept (${hasStamp(r) ? "its gate record has stamps" : "it is tallied or stuffed in a container"})`,
                at,
                by: SYSTEM_ACTOR,
              },
            ],
            tx,
          );
        }
      }
    });
    return { removed, kept };
  }

  // "Retry now" for a shipment update the gate still owes: it is sent straight away; a failed
  // one starts again. Any user; logged.
  async retryShipmentUpdate(id: string, companyId: string, userId: string) {
    const m = await gateMovementRepository.findByIdAny(id, companyId);
    if (!m) throw APIError.notFound("Gate movement not found");
    const rows = await shipmentOutboxRepository.retryNow(id, companyId);
    if (!rows.length) throw APIError.failedPrecondition("Nothing to send to the shipment — it is up to date");
    const by = await userName(userId);
    await gateMovementRepository.appendEvents(id, companyId, [{ kind: "shipmentUpdateRetry", label: "Shipment update: retry now", at: new Date().toISOString(), by }]);
    // Older updates of the same shipments go first, so they are sent now as well.
    await deliverDue({ shipmentIds: [...new Set(rows.map((r) => r.shipmentId))] });
    return gateMovementService.get(id, companyId);
  }

  // A failed shipment update that was set in Shipments by hand: no longer shown. Any user; logged.
  async dismissShipmentUpdate(id: string, companyId: string, userId: string) {
    const m = await gateMovementRepository.findByIdAny(id, companyId);
    if (!m) throw APIError.notFound("Gate movement not found");
    const rows = await shipmentOutboxRepository.dismissFailed(id, companyId);
    if (!rows.length) throw APIError.failedPrecondition("No failed shipment update to dismiss");
    const by = await userName(userId);
    await gateMovementRepository.appendEvents(id, companyId, [
      { kind: "shipmentUpdateDismissed", label: "Failed shipment update dismissed — set in Shipments by hand", at: new Date().toISOString(), by },
    ]);
    return gateMovementService.get(id, companyId);
  }

  // "Shipment may need correcting" after the shipment was corrected in Shipments by hand: no longer
  // shown (the gate job, the cockpit). Any user, as the Dismiss of a failed update; logged.
  async dismissCorrection(id: string, companyId: string, userId: string) {
    const m = await gateMovementRepository.findByIdAny(id, companyId);
    if (!m) throw APIError.notFound("Gate movement not found");
    if (!correctionNeeded(m.events)) throw APIError.failedPrecondition("Nothing to correct on the shipment");
    const by = await userName(userId);
    await gateMovementRepository.appendEvents(id, companyId, [
      { kind: CORRECTION_DISMISSED_EVENT, label: "Shipment corrected in Shipments — dismissed", at: new Date().toISOString(), by },
    ]);
    return gateMovementService.get(id, companyId);
  }

  // The real time of a WH release (Owl Council 2, W11; services/releaseTime): a manager sets when the
  // truck really left - earlier than the stamp, at most 24 hours, with a reason, logged with what it
  // was. The gate-out stamped with the release follows it, the storage clock stops on the new day
  // (it reads the release), and a linked shipment gets the new released day when the day changed.
  async setReleaseTime(id: string, companyId: string, userId: string, role: string, releasedAt: string, reason: string) {
    const m = await gateMovementRepository.findById(id, companyId);
    if (!m) throw APIError.notFound("Gate movement not found");
    const wanted = new Date(releasedAt ?? "");
    const stamped = [...m.events].reverse().find((e) => e.kind === "impRelease");
    const refusal = releaseTimeRefusal({
      isManager: isManager(role),
      released: m.impRelease,
      stampedAt: stamped ? new Date(stamped.at) : null,
      wanted: Number.isNaN(wanted.getTime()) ? null : wanted,
      notBefore: [m.gateIn && !sameTime(m.gateIn, m.impRelease) ? m.gateIn : null, m.receivedAt],
      reason: reason ?? "",
    });
    if (refusal) throw "denied" in refusal ? APIError.permissionDenied(refusal.denied) : APIError.failedPrecondition(refusal.refused);
    const why = needReason(reason, "set the real release time");
    const was = m.impRelease!;
    const by = await userName(userId);
    const withGateOut = sameTime(m.gateOut, was);
    const dayChanged = pragueDate(wanted) !== pragueDate(was);
    // The shipment got the stamp's day (unless Shipments released the job first: then no day of the gate's was sent).
    // Also while the release's own update still waits to be sent (behind an older update of the shipment, Shipments
    // down): the new day is queued after it and is the one that stays (Test Council S3-11).
    const tellShipment =
      !!m.shipmentId &&
      releaseDayGoesToShipment(dayChanged, pragueDate(was), [
        ...(await shipmentOutboxRepository.sentReleasedDays(companyId, m.id, m.shipmentId)),
        ...(await shipmentOutboxRepository.waitingReleasedDays(companyId, m.id)),
      ]);
    await db.transaction(async (tx) => {
      const row = await gateMovementRepository.conditionalUpdate(
        id,
        companyId,
        { impRelease: wanted, ...(withGateOut ? { gateOut: wanted } : {}), updatedBy: by },
        [{ kind: RELEASE_TIME_EVENT, label: `WH release time set to ${stampText(wanted)} by a manager`, at: new Date().toISOString(), by, detail: `was ${stampText(was)} · reason: ${why}` }],
        sql`${sameStamp(t.impRelease, was)} AND ${sameStamp(t.gateOut, m.gateOut)}`,
        tx,
      );
      if (!row) throw APIError.aborted("The record changed meanwhile — reload and try again");
      if (tellShipment) {
        await shipmentOutboxRepository.enqueue(tx, [
          { companyId, movementId: m.id, shipmentId: m.shipmentId!, kind: "released", stamp: "impRelease", payload: { warehouseReleasedDate: pragueDate(wanted) }, actingUserId: userId, actingRole: role },
        ]);
      }
      await syncStockForMovement(tx, companyId, id, { by, why: "WH release time set by a manager" });
    });
    if (tellShipment) await deliverDue(id);
    return gateMovementService.get(id, companyId);
  }

  // Floor mode: a write queued on the phone (offline) was discarded there instead of sent — too old
  // for the server, or failed and given up. Logged on the record so the office sees what never
  // arrived. Any user (the phone's own); nothing else changes.
  async reportFloorWriteLost(id: string, companyId: string, userId: string, input: { label: string; recordedAt: string; reason?: string }) {
    const label = (input?.label ?? "").trim().slice(0, 200);
    if (!label) throw APIError.invalidArgument("Say what was discarded");
    const recorded = new Date(input.recordedAt ?? "");
    if (Number.isNaN(recorded.getTime())) throw APIError.invalidArgument("When it was recorded on the phone is not a time");
    const m = await gateMovementRepository.findById(id, companyId);
    if (!m) throw APIError.notFound("Gate movement not found");
    const by = await userName(userId);
    const reason = (input.reason ?? "").trim().slice(0, 300);
    await gateMovementRepository.appendEvents(id, companyId, [
      {
        kind: FLOOR_WRITE_LOST_EVENT,
        label: `Floor mode: ${label} — discarded on the phone, not sent`,
        at: new Date().toISOString(),
        by,
        detail: [`recorded ${stampText(recorded)}`, reason].filter(Boolean).join(" · "),
      },
    ]);
  }
}

export const gateAdminService = new GateAdminService();
