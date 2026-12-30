import { APIError } from "encore.dev/api";
import { db } from "../db/db";
import {
  claimRepository,
  containerPositionRepository,
  containerRepository,
  dockSlotRepository,
  equipmentRepository,
  savedReportRepository,
  staffRepository,
} from "../repositories/warehouseRecords.repository";
import { gateMovementRepository, type GateMovementRow } from "../repositories/gateMovement.repository";
import { shipmentOutboxRepository } from "../repositories/shipmentOutbox.repository";
import { addDays, movementStorage, pragueDate } from "./storage";
import { directionFits, equipmentCapacityCbm, equipmentType } from "./containerRules";
import { shipments } from "~encore/clients";
import { planningShareFor } from "./planningShare";
import { normalizeContainerNumber } from "../../../lib/containerNumber";
import { containerService, houseRaceError } from "./container.service";
import { deliverDue } from "./shipmentOutbox.service";
import { isManager, userName } from "./users";
import { closedNumberChange, closedSealChange, directionChangeRefusal, papersSealChange, staleSealRefusal } from "./containerSeam";
import { sql } from "drizzle-orm";
import { warehouseContainerTable } from "../schemas/warehouseRecords.schema";
import type { GateEvent } from "../schemas/gateMovement.schema";
import type { MasterJobBoxItem } from "../interfaces/records.interfaces";
import {
  DOCK_SLOT_DEFAULT_MIN,
  DOCK_SLOT_MAX_MIN,
  DOCK_SLOT_MIN_MIN,
  DOCK_SLOT_NEEDS_POSITION,
  DOCK_SLOT_STATUSES,
  directionOfVisit,
  slotEnd,
  slotHoldsDock,
  slotWindow,
} from "./dockSlots";
import type {
  warehouseClaimTable,
  warehouseDockSlotTable,
  warehouseEquipmentTable,
  warehouseSavedReportTable,
  warehouseStaffTable,
} from "../schemas/warehouseRecords.schema";
import type {
  LaneFill,
  MonthlySummary,
  ShipmentUpdateHealth,
  WarehouseClaimInput,
  WarehouseClaimItem,
  WarehouseContainerInput,
  WarehouseDockSlotInput,
  WarehouseDockSlotItem,
  WarehouseEquipmentInput,
  WarehouseEquipmentItem,
  WarehouseReportSummary,
  WarehouseSavedReportInput,
  WarehouseSavedReportItem,
  WarehouseStaffInput,
  WarehouseStaffItem,
} from "../interfaces/records.interfaces";
import { isDeadlock, isExclusionViolation } from "../../../lib/db/errors";
import { isCzechHoliday } from "../../../lib/workingDays";
import type { Tx } from "../repositories/warehouseSection.repository";

type ContainerRow = typeof warehouseContainerTable.$inferSelect;
type SlotRow = typeof warehouseDockSlotTable.$inferSelect;

const DAY = 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const stamps = (r: { createdAt: Date; updatedAt: Date }) => ({ createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString() });
const notFound = (what: string) => APIError.notFound(`${what} not found`);

// Whole days between two YYYY-MM-DD dates (UTC calendar days).
const dayIndex = (d: string) => Math.floor(Date.parse(`${d}T00:00:00Z`) / DAY);
// Today in Prague (the warehouse's day), as the gate stamps and the storage clock count it.
const todayIso = (now = new Date()) => pragueDate(now);

const requireText = (value: string | undefined, label: string) => {
  if (value !== undefined && !value.trim()) throw APIError.invalidArgument(`${label} is required`);
};
// A real calendar day: "2026-02-30" is refused (Date would roll it to 2 March).
export const isCalendarDate = (value: string) => {
  if (!DATE.test(value)) return false;
  const t = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === value;
};
const checkDate = (value: string | undefined, label: string) => {
  if (value && !isCalendarDate(value)) throw APIError.invalidArgument(`${label} must be a date (YYYY-MM-DD)`);
};

// ---------- Containers ----------


function containerFields(input: WarehouseContainerInput) {
  requireText(input.number, "Container number");
  for (const [key, label] of [
    ["gatedIn", "Gated in"],
    ["gatedOut", "Gated out"],
    ["detentionExpiry", "Detention expiry"],
  ] as const) {
    checkDate(input[key], label);
  }
  if (input.direction !== undefined && !["Loading", "Unloading"].includes(input.direction)) {
    throw APIError.invalidArgument("Direction must be Loading or Unloading");
  }
  // (The reasons are words for the history and `expectedSeal` what the form was opened with, not fields of the container: Test Council S5-03.)
  const { sealChangeReason: _sealChangeReason, numberChangeReason: _numberChangeReason, expectedSeal: _expectedSeal, ...columns } = input;
  const out: WarehouseContainerInput = { ...columns, ...(input.number !== undefined ? { number: input.number.trim().toUpperCase() } : {}) };
  for (const key of ["seal", "bookingNumber", "mblNumber", "vessel", "voyage", "plate"] as const) if (out[key] !== undefined) out[key] = out[key]!.trim();
  return out;
}

/** Refuses a container number another live container of the company (not gated out yet) holds. */
async function refuseNumberTaken(tx: Parameters<typeof containerRepository.otherWithNumber>[0], companyId: string, number: string | undefined, exceptId?: string) {
  const other = await containerRepository.otherWithNumber(tx, companyId, normalizeContainerNumber(number), exceptId);
  if (other) throw APIError.failedPrecondition(`Container ${other.number} is in the warehouse already — open it instead of making a second one (it can be made again once that one has gated out)`);
}

/** The container direction a position belongs in: výdej (import cargo) is stripped, příjem stuffed. */
const directionForVisit = (visit: string) => (visit === "výdej" ? "Unloading" : "Loading");

/** The container direction a Master Job's Trade Direction gives; null when it is neither Import nor Export (it is asked then). */
export const directionForTrade = (tradeDirection: string): "Loading" | "Unloading" | null => (/export/i.test(tradeDirection) ? "Loading" : /import/i.test(tradeDirection) ? "Unloading" : null);

/** An MCZ number as Master Jobs hold it: typed in small letters it is the same one. */
const mczTyped = (mczNumber: string | undefined) => (mczNumber ?? "").trim().toUpperCase();

class WarehouseRecordsService {
  async listContainers(companyId: string) {
    return containerService.items(await containerRepository.listForCompany(companyId, 5000), companyId);
  }

  private async containerById(id: string, companyId: string) {
    return containerService.detail(id, companyId);
  }

  // The register form. With a position (`movementId`), the container is registered for it: the
  // position becomes its house (as before containers held many positions); a container with no
  // direction given takes the one the position belongs in. The container and its house are
  // written in one transaction, so a house refused (the position taken by another container at
  // the same moment) leaves no container behind. The new row is seen by no one else until the
  // commit, so it needs no lock of its own; the position is locked and checked in addPositionsInTx.
  async createContainer(companyId: string, input: WarehouseContainerInput, userId = "", extra: { masterJobId?: string; events?: GateEvent[] } = {}) {
    if (!input.number?.trim()) throw APIError.invalidArgument("Container number is required");
    // Read before the transaction for the direction it gives and to answer "not found" early; it is
    // read again under its lock in the transaction.
    const movement = input.movementId ? await gateMovementRepository.findById(input.movementId, companyId) : null;
    if (input.movementId && !movement) throw APIError.invalidArgument("Position not found");
    const fields = containerFields(input);
    if (movement && fields.direction === undefined) fields.direction = directionForVisit(movement.visit);
    // Who adds the house is read before the transaction: no lock is held while auth answers.
    const by = movement ? await userName(userId) : "";
    let id: string;
    try {
      id = await db.transaction(async (tx) => {
        // The position is locked before the container is inserted: the container row points at it
        // (wh_container_movement_fk), and that insert's key-share lock, taken by two creates at once,
        // would deadlock their FOR UPDATE of the position. Locked first, the second create waits and
        // then finds the position taken.
        if (movement) await gateMovementRepository.lockLive(tx, [movement.id], companyId);
        await refuseNumberTaken(tx, companyId, fields.number);
        const row = await containerRepository.insertTx(tx, companyId, {
          ...(fields as Omit<typeof warehouseContainerTable.$inferInsert, "companyId">),
          ...(extra.masterJobId ? { masterJobId: extra.masterJobId } : {}),
          ...(extra.events?.length ? { events: extra.events } : {}),
        });
        if (movement) {
          await this.checkRegisterLink(tx, companyId, row.direction, movement);
          await containerService.addPositionsInTx(tx, row, companyId, by, [movement.id], { fromRegister: true });
        }
        return row.id;
      });
    } catch (err) {
      throw houseRaceError(err);
    }
    return this.containerById(id, companyId);
  }

  /**
   * A Master Job as the "From a master job" form shows it (Owl Council 2, L7 / W9): its booking, Master
   * B/L, vessel and container lines, each with whether a live warehouse container of that number exists.
   */
  async masterJobBox(companyId: string, mczNumber: string): Promise<MasterJobBoxItem> {
    const mcz = mczTyped(mczNumber);
    if (!mcz) throw APIError.invalidArgument("Type the master job's MCZ number");
    const [box] = (await shipments._internalMasterJobBoxes({ mczNumbers: [mcz] })).masterJobs;
    if (!box) throw APIError.notFound(`No master job ${mcz}`);
    const live = await containerRepository.listForCompany(companyId, 5000);
    const open = new Map(live.filter((c) => !c.gateOutAt).map((c) => [normalizeContainerNumber(c.number), c.id]));
    const isCancelled = new Set((box.houses ?? []).filter((h) => h.cancelled).map((h) => h.shipmentId));
    return {
      id: box.id,
      mczNumber: box.mczNumber,
      tradeDirection: box.tradeDirection,
      bookingNumber: box.bookingNumber,
      masterBolNumber: box.masterBolNumber,
      vessel: box.vessel,
      voyage: box.voyage,
      pod: box.pod,
      containers: box.containers.map((l) => {
        const cancelled = l.shipmentIds.filter((id) => isCancelled.has(id)).length;
        return { containerNumber: l.containerNumber, sealNumber: l.sealNumber, type: l.type, houses: l.shipmentIds.length - cancelled, cancelled, inWarehouse: open.get(normalizeContainerNumber(l.containerNumber)) ?? null };
      }),
    };
  }

  /**
   * A warehouse container made from a Master Job's container line (L7 / W9): its number, type and the
   * Master Job's booking, Master B/L, vessel, Port of Discharge and carrier are taken from the Master
   * Job - nothing typed again. An import box keeps the line's seal as the seal on the papers (the seal
   * on the door is recorded at the customs step); an export box gets its seal at the close, which then
   * goes back onto the line. The houses on the line are offered first (and ticked) in the house picker.
   * `askedDirection`: what the person said, used only when the Trade Direction is neither Import nor Export.
   */
  async createFromMasterJob(companyId: string, userId: string, mczNumber: string, containerNumber: string, askedDirection?: string) {
    const mcz = mczTyped(mczNumber);
    const [box] = mcz ? (await shipments._internalMasterJobBoxes({ mczNumbers: [mcz] })).masterJobs : [];
    if (!box) throw APIError.notFound(`No master job ${mcz || "named"}`);
    const line = box.containers.find((l) => normalizeContainerNumber(l.containerNumber) === normalizeContainerNumber(containerNumber));
    if (!line) throw APIError.notFound(`Master job ${box.mczNumber} has no container ${containerNumber}`);
    const direction = directionForTrade(box.tradeDirection) ?? (askedDirection === "Loading" || askedDirection === "Unloading" ? askedDirection : null);
    if (!direction) {
      throw APIError.failedPrecondition(`Master job ${box.mczNumber} ${box.tradeDirection.trim() ? `is ${box.tradeDirection.trim()}` : "has no Trade Direction"} — say whether the container is unloaded here (import) or loaded (export)`);
    }
    const isCancelled = new Set((box.houses ?? []).filter((h) => h.cancelled).map((h) => h.shipmentId));
    const houses = line.shipmentIds.filter((id) => !isCancelled.has(id)).length;
    const by = await userName(userId);
    const made = await this.createContainer(
      companyId,
      {
        number: line.containerNumber,
        equipment: equipmentType(line.type),
        direction,
        seal: direction === "Unloading" ? line.sealNumber : "",
        bookingNumber: box.bookingNumber,
        mblNumber: box.masterBolNumber,
        vessel: box.vessel,
        voyage: box.voyage,
        masterJob: box.mczNumber,
        dischargePort: box.pod,
        carrier: box.shippingLine,
      },
      userId,
      {
        masterJobId: box.id,
        events: [{ kind: "fromMasterJob", label: `Made from master job ${box.mczNumber}, container ${line.containerNumber} (${houses} house${houses === 1 ? "" : "s"} on it)`, at: new Date().toISOString(), by }],
      },
    );
    // Deleted while the container was being made: Shipments looks for containers after its deletion, this looks for the
    // master job after the container is there, so one of the two finds the other. One that can't be asked keeps it.
    const still = await shipments._internalMasterJobBoxes({ ids: [box.id] }).catch(() => null);
    if (still && still.masterJobs.length === 0) {
      await this.deleteContainer(made.id, companyId);
      throw APIError.failedPrecondition(`Master job ${box.mczNumber} was deleted meanwhile, so the container was not made`);
    }
    return made;
  }

  // The register form's position becomes a house of the container: only the direction and the
  // one-container rule apply (the plan and tally screens check the rest) - and, for an import
  // container, that the position is not received yet (addPositionsInTx: its tally receives it).
  // Names the other container; addPositionsInTx checks the same again under the position's lock.
  private async checkRegisterLink(tx: Tx, companyId: string, direction: string, movement: GateMovementRow, exceptContainer?: string) {
    if (!directionFits(direction, movement.visit)) {
      throw APIError.invalidArgument(
        direction === "Loading" ? "This position is outgoing cargo (výdej) — it belongs in an import (Unloading) container" : "This position is inbound cargo (příjem) — it belongs in an export (Loading) container",
      );
    }
    const other = await containerPositionRepository.liveForMovement(tx, movement.id, companyId);
    if (other && other.containerId !== exceptContainer) {
      const c = await containerRepository.findById(other.containerId, companyId, tx);
      throw APIError.failedPrecondition(`This position is already in container ${c?.number ?? "another container"} — take it out there first`);
    }
  }

  // One transaction with the container locked first, so the checks read it as it is: a stamp, a
  // tally or another save at the same moment waits for this one or is seen by it. A relink takes
  // the old house out, saves the form and adds the new house together - a refused house leaves
  // the old one in place, never a container with neither.
  async updateContainer(id: string, companyId: string, input: WarehouseContainerInput, userId = "", role = "user") {
    const fields = containerFields(input);
    const relinkTo = input.movementId !== undefined ? input.movementId || null : undefined;
    // The new position, read before the transaction to answer "not found" early; it is locked and
    // checked again in the transaction (addPositionsInTx).
    const movement = relinkTo ? await gateMovementRepository.findById(relinkTo, companyId) : null;
    if (relinkTo && !movement) throw APIError.invalidArgument("Position not found");
    // No lock is held while auth answers. (A number or seal corrected after the gate-out is logged with the name too.)
    const by = relinkTo !== undefined || fields.number !== undefined || fields.seal !== undefined ? await userName(userId) : "";
    if (fields.seal !== undefined) await this.refusePapersSealOfMasterJob(id, companyId, fields.seal);
    let owed: string[];
    let sealSent = false;
    try {
      owed = await db.transaction(async (tx) => {
        const stored = await containerRepository.lock(tx, id, companyId);
        if (!stored) throw notFound("Container");
        // A colleague changed the seal (or closed the box under one) since the form was opened: theirs is shown, not overwritten.
        const stale = staleSealRefusal(stored, fields.seal, input.expectedSeal);
        if (stale) throw APIError.aborted(stale).withDetails({ seal: stored.seal });
        // The typed yard dates follow the container's stamps once there are stamps.
        if (fields.gatedIn !== undefined && stored.gateInAt && fields.gatedIn !== stored.gatedIn) {
          throw APIError.failedPrecondition("Gated in follows the container's gate-in stamp — a manager can void the stamp");
        }
        if (fields.gatedOut !== undefined && stored.gateOutAt && fields.gatedOut !== stored.gatedOut) {
          throw APIError.failedPrecondition("Gated out follows the container's gate-out stamp — a manager can void the stamp");
        }
        // Once the container is gated in, only its gate-out stamp takes it out (it checks the houses).
        if (fields.gatedOut !== undefined && stored.gateInAt && !stored.gateOutAt && fields.gatedOut !== stored.gatedOut) {
          throw APIError.failedPrecondition("The container is gated in — stamp its Container gate-out on the container page (Gated out follows that stamp)");
        }
        // A number changed to one another live container holds is refused (Owl Council 2, T14).
        if (fields.number !== undefined && normalizeContainerNumber(fields.number) !== normalizeContainerNumber(stored.number) && !stored.gateOutAt) {
          await refuseNumberTaken(tx, companyId, fields.number, id);
        }
        // A container that has gated out: its number and seal are evidence (Owl Council 2, C6) - a
        // manager corrects them, and the container's history keeps what they were.
        const evidence: GateEvent[] = [];
        if (stored.gateOutAt) {
          for (const [key, label] of [["number", "Container number"], ["seal", "Seal"]] as const) {
            const next = fields[key];
            if (next === undefined || next === stored[key]) continue;
            if (!isManager(role)) throw APIError.permissionDenied(`The container has gated out — its ${label.toLowerCase()} is evidence, only a manager corrects it`);
            evidence.push({ kind: "containerEvidenceChanged", label: `${label} corrected after the gate-out: ${next || "cleared"}`, at: new Date().toISOString(), by, detail: `was ${stored[key] || "—"}` });
          }
        }
        // The number of a closed export box still here: a manager's, with a reason, logged, as its seal below.
        const numberChange = closedNumberChange(stored, fields.number, isManager(role), input.numberChangeReason);
        if (numberChange && "denied" in numberChange) throw APIError.permissionDenied(numberChange.denied);
        if (numberChange && "refused" in numberChange) throw APIError.invalidArgument(numberChange.refused);
        if (numberChange) evidence.push({ kind: "closedNumberChanged", label: numberChange.label, at: new Date().toISOString(), by, detail: numberChange.detail });
        // The seal on the papers of an import box is what the door seal is checked against before stripping (C7).
        // Once the box is gated in, or its customs step is recorded, only a manager changes it, with a reason, and
        // the history keeps what it was (Test Council S5-03: a clerk "corrected" it to the seal on the door, and
        // the check passed with no note).
        const sealChange = papersSealChange(stored, fields.seal, isManager(role), input.sealChangeReason, fields.direction);
        if (sealChange && "denied" in sealChange) throw APIError.permissionDenied(sealChange.denied);
        if (sealChange && "refused" in sealChange) throw APIError.invalidArgument(sealChange.refused);
        if (sealChange) evidence.push({ kind: "papersSealChanged", label: sealChange.label, at: new Date().toISOString(), by, detail: sealChange.detail });
        // The seal of a closed export box still here: a manager's, with a reason, logged - and sent to its Master Job again.
        const closedChange = closedSealChange(stored, fields.seal, isManager(role), input.sealChangeReason);
        if (closedChange && "denied" in closedChange) throw APIError.permissionDenied(closedChange.denied);
        if (closedChange && "refused" in closedChange) throw APIError.invalidArgument(closedChange.refused);
        if (closedChange) evidence.push({ kind: "closedSealChanged", label: closedChange.label, at: new Date().toISOString(), by, detail: closedChange.detail });
        sealSent = !!closedChange;
        // A box made from a Master Job stays that one's: a text typed over its number changed nothing but the text.
        if (stored.masterJobId && fields.masterJob !== undefined && fields.masterJob.trim() !== stored.masterJob.trim()) {
          throw APIError.failedPrecondition(`The container was made from master job ${stored.masterJob} — its master job does not change`);
        }
        // The VGM of an export box is worked out and sent on its card (C13 / W7): what the old form typed - a
        // cargo weight, a method, "Submitted" - is no longer taken (Test Council S5-13); the tare stays.
        if (stored.direction === "Loading") for (const key of ["cargoKg", "vgmMethod", "vgmDeclaredBy", "vgmDeclaredAt", "vgmStatus"] as const) delete fields[key];
        const relink = relinkTo !== undefined && relinkTo !== stored.movementId;
        if (relink && movement) await this.checkRegisterLink(tx, companyId, fields.direction ?? stored.direction, movement, id);
        const houses = await containerPositionRepository.listForContainers([id], companyId, tx);
        // Not once the box is gated in or its customs step is recorded: flipping an emptied import box to
        // "Loading" and back got the papers seal changed past the check above, with no History line.
        const turned = directionChangeRefusal(stored, fields.direction, houses.length);
        if (turned) throw APIError.failedPrecondition(turned);
        if (relink) {
          // The old and the new position locked together, in id order after the container, as
          // every container action takes them - two relinks crossing each other never deadlock.
          await gateMovementRepository.lockLive(
            tx,
            [stored.movementId, movement?.id].filter((x): x is string => !!x),
            companyId,
          );
          const old = houses.find((h) => h.movementId === stored.movementId);
          if (old && (old.stuffedAt || old.tallyOutcome)) throw APIError.failedPrecondition("The position is stuffed or tallied in this container — it stays");
          if (old) await containerService.removePositionInTx(tx, stored, companyId, by, old.movementId);
        }
        const row = await containerRepository.updateTx(tx, id, companyId, evidence.length ? { ...fields, events: sql`${warehouseContainerTable.events} || ${JSON.stringify(evidence)}::jsonb` } : fields);
        if (!row) throw notFound("Container");
        if (relink && movement) await containerService.addPositionsInTx(tx, row, companyId, by, [movement.id], { fromRegister: true });
        return fields.plate !== undefined ? containerService.plateChangedInTx(tx, stored, fields.plate, companyId, userId, role) : [];
      });
    } catch (err) {
      throw houseRaceError(err);
    }
    // Delivered once committed: the shipments are another service.
    if (owed.length) await deliverDue({ shipmentIds: owed });
    // One that could not be sent is in the container's history, its page offers to send it again, and the answer says it.
    const notice = sealSent ? await containerService.sealToMasterJob(id, companyId, userId) : "";
    return { container: await this.containerById(id, companyId), notice };
  }

  /**
   * The seal on the papers of an import box made from a Master Job is its line's, read at the customs step: a
   * correction typed here was thrown away there with no word. It is refused, saying where to correct it. A line
   * that names no seal, or a Master Job that cannot be read, leaves the box its own. Once the stripping has started that
   * step is over and reads nothing more: a manager corrects the seal here, with a reason (papersSealChange).
   */
  private async refusePapersSealOfMasterJob(id: string, companyId: string, seal: string): Promise<void> {
    const c = await containerRepository.findById(id, companyId);
    if (!c?.masterJobId || c.direction === "Loading" || c.gateOutAt || c.strippingStartedAt || seal.trim() === c.seal.trim()) return;
    const lineSeal = await containerService.masterJobLineSeal(c);
    if (!lineSeal || normalizeContainerNumber(lineSeal) === normalizeContainerNumber(seal)) return;
    throw APIError.failedPrecondition(`The seal on the papers of this container comes from master job ${c.masterJob}: correct it there, on the container's line — the customs step reads it from there`);
  }

  // Deleting a container takes its houses out (kept as history); refused once a house is stuffed
  // or tallied, or the container has stamps. Checked and done in one transaction with the
  // container locked first: a stamp or a tally at the same moment (they lock it first too) either
  // happened before - and the delete is refused - or waits and then finds no container.
  async deleteContainer(id: string, companyId: string) {
    await db.transaction(async (tx) => {
      const c = await containerRepository.lock(tx, id, companyId);
      if (!c) throw notFound("Container");
      const houses = await containerPositionRepository.listForContainers([id], companyId, tx);
      const blocked = containerService.deleteBlocked(c, houses);
      if (blocked) throw APIError.failedPrecondition(blocked);
      if (!(await containerRepository.softDeleteTx(tx, id, companyId))) throw notFound("Container");
      await containerPositionRepository.softRemove(
        tx,
        houses.map((h) => h.id),
        companyId,
      );
    });
  }

  // ---------- Dock slots ----------
  // A slot books a dock door for a position (its gate movement): direction, reference, party and
  // vehicle come from the position. The same door is never booked twice for overlapping times —
  // the database refuses it (EXCLUDE constraint, migration 0016); the check before it only names
  // the clashing slot. Cancelled and Completed slots free the door.

  private slotItem = (s: SlotRow, movement?: GateMovementRow | null): WarehouseDockSlotItem => {
    const { companyId: _c, deletedAt: _d, createdAt: _ca, updatedAt: _ua, startsAt, endsAt, ...fields } = s;
    return {
      ...fields,
      warehouseTaskId: movement?.warehouseTaskId ?? null,
      positionRef: movement?.positionRef ?? "",
      customer: movement?.customer ?? "",
      visit: movement?.visit ?? "",
      startsAt: startsAt ? startsAt.toISOString() : null,
      endsAt: endsAt ? endsAt.toISOString() : null,
      end: slotEnd(s),
      ...stamps(s),
    };
  };

  // What a create (no `stored`) or an update writes: the input checked, merged with the stored
  // slot, the position's fields filled in and the start / end recomputed in Prague time.
  private async slotValues(companyId: string, input: WarehouseDockSlotInput, stored?: SlotRow) {
    checkDate(input.date, "Date");
    if (input.time !== undefined && !TIME.test(input.time)) throw APIError.invalidArgument("Time must be HH:MM");
    requireText(input.dock, "Dock");
    if (input.direction !== undefined && !["IN", "OUT"].includes(input.direction)) throw APIError.invalidArgument("Direction must be IN or OUT");
    if (input.status !== undefined && !(DOCK_SLOT_STATUSES as readonly string[]).includes(input.status)) {
      throw APIError.invalidArgument(`Status must be one of: ${DOCK_SLOT_STATUSES.join(", ")}`);
    }
    if (
      input.durationMin !== undefined &&
      (!Number.isInteger(input.durationMin) || input.durationMin < DOCK_SLOT_MIN_MIN || input.durationMin > DOCK_SLOT_MAX_MIN || input.durationMin % 15)
    ) {
      throw APIError.invalidArgument(`Duration must be ${DOCK_SLOT_MIN_MIN}–${DOCK_SLOT_MAX_MIN} minutes, in steps of 15`);
    }
    const { movementId: inputMovement, ...rest } = input;
    const values: Partial<typeof warehouseDockSlotTable.$inferInsert> = { ...rest };
    if (rest.dock !== undefined) values.dock = rest.dock.trim().replace(/\s+/g, " ");
    for (const key of ["reference", "party", "vehicle", "note"] as const) if (rest[key] !== undefined) values[key] = rest[key]!.trim();

    const movementId = inputMovement !== undefined ? inputMovement || null : (stored?.movementId ?? null);
    const relinked = movementId !== (stored?.movementId ?? null);
    if (!movementId && DOCK_SLOT_NEEDS_POSITION && (!stored || stored.movementId)) {
      throw APIError.invalidArgument("Pick the position this dock slot is for");
    }
    let movement: GateMovementRow | null = null;
    if (movementId) {
      // A new link must be a live position of this company; a kept link may be archived since.
      movement = relinked ? await gateMovementRepository.findById(movementId, companyId) : await gateMovementRepository.findByIdAny(movementId, companyId);
      if (!movement) throw APIError.invalidArgument("Position not found — it may be archived");
      values.direction = directionOfVisit(movement.visit);
      if (relinked) {
        values.reference ||= movement.positionRef || movement.gateRef;
        values.party ||= movement.customer;
        values.vehicle ||= movement.plate;
      }
    }
    values.movementId = movementId;

    const date = values.date ?? stored?.date ?? "";
    // The docks do not work on a Czech public holiday, whatever weekday it falls on - as a trip's
    // slot is never booked then (tripSlotWindow, lib/workingDays). Checked when a slot is booked or
    // moved to the day: one already on it can still be completed or cancelled.
    if (isCalendarDate(date) && date !== stored?.date && isCzechHoliday(date)) {
      throw APIError.failedPrecondition(`The docks do not work on ${date}, a Czech public holiday — pick another day`);
    }
    const time = values.time ?? stored?.time ?? "";
    const durationMin = values.durationMin ?? stored?.durationMin ?? DOCK_SLOT_DEFAULT_MIN;
    if (isCalendarDate(date) && TIME.test(time)) Object.assign(values, slotWindow(date, time, durationMin));
    return {
      values,
      dock: values.dock ?? stored?.dock ?? "",
      status: values.status ?? stored?.status ?? "Booked",
      startsAt: values.startsAt ?? stored?.startsAt ?? null,
      endsAt: values.endsAt ?? stored?.endsAt ?? null,
      movement,
    };
  }

  private async clashMessage(companyId: string, dock: string, startsAt: Date, endsAt: Date, exceptId?: string, tx?: Tx) {
    const o = await dockSlotRepository.findOverlap(companyId, dock, startsAt, endsAt, exceptId, tx);
    if (!o) return null;
    return `${o.dock} is already booked ${o.time}–${slotEnd(o)} on ${o.date} for ${o.reference || "another booking"} — pick another time or door`;
  }

  // Runs the write in a transaction that has taken the door first (lockDock), so a booking of the
  // same door at the same moment - by hand or by a trip - waits and then finds this one: a clash is
  // a 409 naming the other slot. The constraint (and a deadlock it could still meet) answers the same.
  private async writeSlot<T>(companyId: string, v: Awaited<ReturnType<typeof this.slotValues>>, exceptId: string | undefined, write: (tx: Tx) => Promise<T>) {
    try {
      return await db.transaction(async (tx) => {
        if (v.startsAt && v.endsAt && slotHoldsDock({ status: v.status })) {
          await dockSlotRepository.lockDock(tx, companyId, v.dock);
          const clash = await this.clashMessage(companyId, v.dock, v.startsAt, v.endsAt, exceptId, tx);
          if (clash) throw APIError.alreadyExists(clash);
        }
        return write(tx);
      });
    } catch (err) {
      if (!isExclusionViolation(err) && !isDeadlock(err)) throw err;
      const clash = v.startsAt && v.endsAt ? await this.clashMessage(companyId, v.dock, v.startsAt, v.endsAt, exceptId) : null;
      throw APIError.alreadyExists(clash ?? `${v.dock} is already booked at that time — pick another time or door`);
    }
  }

  // The slots are labelled from the positions they name, read by id (live ones, as before: an
  // archived position's slot shows no reference) - not every gate record of the company.
  async listDockSlots(companyId: string) {
    const rows = await dockSlotRepository.listForCompany(companyId, 5000);
    const ids = [...new Set(rows.map((s) => s.movementId).filter((x): x is string => !!x))];
    const movements = new Map((await gateMovementRepository.findByIds(ids, companyId)).map((m) => [m.id, m]));
    return rows.map((s) => this.slotItem(s, s.movementId ? movements.get(s.movementId) : undefined));
  }

  private async slotById(id: string, companyId: string) {
    const s = await dockSlotRepository.getByIdForCompany(id, companyId);
    if (!s) throw notFound("Dock slot");
    return this.slotItem(s, s.movementId ? await gateMovementRepository.findByIdAny(s.movementId, companyId) : null);
  }

  async createDockSlot(companyId: string, input: WarehouseDockSlotInput) {
    if (!input.date || !input.time || !input.dock?.trim()) throw APIError.invalidArgument("Date, time and dock are required");
    const v = await this.slotValues(companyId, input);
    const row = await this.writeSlot(companyId, v, undefined, (tx) =>
      dockSlotRepository.insertTx(tx, { ...(v.values as Omit<typeof warehouseDockSlotTable.$inferInsert, "companyId">), companyId }),
    );
    return this.slotById(row.id, companyId);
  }

  async updateDockSlot(id: string, companyId: string, input: WarehouseDockSlotInput) {
    const stored = await dockSlotRepository.getByIdForCompany(id, companyId);
    if (!stored) throw notFound("Dock slot");
    const v = await this.slotValues(companyId, input, stored);
    const row = await this.writeSlot(companyId, v, id, (tx) => dockSlotRepository.updateTx(tx, id, companyId, v.values));
    if (!row) throw notFound("Dock slot");
    return this.slotById(id, companyId);
  }

  async deleteDockSlot(id: string, companyId: string) {
    if (!(await dockSlotRepository.softDeleteForCompany(id, companyId))) throw notFound("Dock slot");
  }

  // ---------- Shift roster ----------

  private staffItem = (s: typeof warehouseStaffTable.$inferSelect): WarehouseStaffItem => {
    const { companyId: _c, deletedAt: _d, createdAt: _ca, updatedAt: _ua, ...fields } = s;
    return { ...fields, ...stamps(s) };
  };

  async listStaff(companyId: string) {
    return (await staffRepository.listForCompany(companyId)).map(this.staffItem);
  }

  async createStaff(companyId: string, input: WarehouseStaffInput) {
    if (!input.name?.trim()) throw APIError.invalidArgument("Name is required");
    return this.staffItem(await staffRepository.createForCompany(companyId, input as typeof warehouseStaffTable.$inferInsert));
  }

  async updateStaff(id: string, companyId: string, input: WarehouseStaffInput) {
    requireText(input.name, "Name");
    const row = await staffRepository.updateForCompany(id, companyId, input);
    if (!row) throw notFound("Shift roster entry");
    return this.staffItem(row);
  }

  async deleteStaff(id: string, companyId: string) {
    if (!(await staffRepository.softDeleteForCompany(id, companyId))) throw notFound("Shift roster entry");
  }

  // ---------- Equipment ----------

  private equipmentItem = (e: typeof warehouseEquipmentTable.$inferSelect): WarehouseEquipmentItem => {
    const { companyId: _c, deletedAt: _d, createdAt: _ca, updatedAt: _ua, ...fields } = e;
    return { ...fields, ...stamps(e) };
  };

  async listEquipment(companyId: string) {
    return (await equipmentRepository.listForCompany(companyId)).map(this.equipmentItem);
  }

  async createEquipment(companyId: string, input: WarehouseEquipmentInput) {
    if (!input.code?.trim()) throw APIError.invalidArgument("Equipment ID is required");
    return this.equipmentItem(await equipmentRepository.createForCompany(companyId, input as typeof warehouseEquipmentTable.$inferInsert));
  }

  async updateEquipment(id: string, companyId: string, input: WarehouseEquipmentInput) {
    requireText(input.code, "Equipment ID");
    const row = await equipmentRepository.updateForCompany(id, companyId, input);
    if (!row) throw notFound("Equipment");
    return this.equipmentItem(row);
  }

  async deleteEquipment(id: string, companyId: string) {
    if (!(await equipmentRepository.softDeleteForCompany(id, companyId))) throw notFound("Equipment");
  }

  // ---------- Claims ----------

  private claimItem = (c: typeof warehouseClaimTable.$inferSelect): WarehouseClaimItem => {
    const { companyId: _c, deletedAt: _d, createdAt: _ca, updatedAt: _ua, ...fields } = c;
    return { ...fields, ...stamps(c) };
  };

  async listClaims(companyId: string) {
    return (await claimRepository.listForCompany(companyId)).map(this.claimItem);
  }

  // Claims are numbered CL-YY-0001 per company and (Prague) year; numbers are never reused
  // and never repeat when two claims are created at once.
  async createClaim(companyId: string, input: WarehouseClaimInput, now = new Date()) {
    checkDate(input.raised, "Raised");
    const year = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Prague", year: "2-digit" }).format(now);
    const row = await claimRepository.createNumbered(companyId, `CL-${year}-`, { ...input, raised: input.raised || todayIso(now) } as typeof warehouseClaimTable.$inferInsert);
    return this.claimItem(row);
  }

  async updateClaim(id: string, companyId: string, input: WarehouseClaimInput) {
    checkDate(input.raised, "Raised");
    const row = await claimRepository.updateForCompany(id, companyId, input);
    if (!row) throw notFound("Claim");
    return this.claimItem(row);
  }

  async deleteClaim(id: string, companyId: string) {
    if (!(await claimRepository.softDeleteForCompany(id, companyId))) throw notFound("Claim");
  }

  // ---------- Report library ----------

  private reportItem = (r: typeof warehouseSavedReportTable.$inferSelect): WarehouseSavedReportItem => {
    const { companyId: _c, deletedAt: _d, createdAt: _ca, updatedAt: _ua, ...fields } = r;
    return { ...fields, ...stamps(r) };
  };

  async listSavedReports(companyId: string) {
    return (await savedReportRepository.listForCompany(companyId)).map(this.reportItem);
  }

  async createSavedReport(companyId: string, input: WarehouseSavedReportInput) {
    if (!input.name?.trim()) throw APIError.invalidArgument("Report name is required");
    return this.reportItem(await savedReportRepository.createForCompany(companyId, input as typeof warehouseSavedReportTable.$inferInsert));
  }

  async updateSavedReport(id: string, companyId: string, input: WarehouseSavedReportInput) {
    requireText(input.name, "Report name");
    const row = await savedReportRepository.updateForCompany(id, companyId, input);
    if (!row) throw notFound("Report");
    return this.reportItem(row);
  }

  async deleteSavedReport(id: string, companyId: string) {
    if (!(await savedReportRepository.softDeleteForCompany(id, companyId))) throw notFound("Report");
  }

  // ---------- Calculated reports ----------

  // Reads every live gate record (gateMovementRepository.listAll): the storage figures count all
  // cargo in the warehouse now, and the throughput / monthly summaries any record received or
  // dispatched in their weeks, whatever its age - a bounded read would undercount them.
  async reportSummary(companyId: string, now = new Date()): Promise<WarehouseReportSummary> {
    const [movements, containerRows, slots, health] = await Promise.all([
      gateMovementRepository.listAll(companyId),
      containerRepository.listForCompany(companyId, 5000),
      dockSlotRepository.listForCompany(companyId, 5000),
      shipmentOutboxRepository.health(companyId),
    ]);
    // Lane fill against the volume a box is planned to, as Co-Loading plans it.
    const planningShare = await planningShareFor(companyId);
    return buildReportSummary(movements, containerRows, slots, now, health, planningShare);
  }
}

// ---------- report calculations (pure, exported for tests) ----------

// The Prague day of a stamp, as the gate and the storage clock count it (a gate-in at 00:30 in
// Prague is that day, not the UTC day before).
const isoDate = (d: Date | null) => (d ? pragueDate(d) : "");
// The Prague day of an ISO instant stored as text (a survey's time); "" when it is none.
const pragueDayOf = (at: string | null | undefined) => {
  const t = at ? Date.parse(at) : NaN;
  return Number.isNaN(t) ? "" : pragueDate(new Date(t));
};
// Received = gate-in (or load-in date); dispatched = gate-out (or the WH release stamp, or the
// gate-out of the container the cargo left in).
const receivedOn = (m: GateMovementRow) => isoDate(m.gateIn) || m.loadInDate;
// (Inbound cargo that left stuffed in a container: the container's gate-out.)
const dispatchedOn = (m: GateMovementRow) => isoDate(m.gateOut) || isoDate(m.impRelease) || isoDate(m.leftAt ?? null);
const wmOf = (m: GateMovementRow) => Math.max(m.measureCbm, m.weightKg / 1000);
const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

// ISO week number and the Monday that starts it.
function isoWeek(date: Date) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7;
  const monday = new Date(d.getTime() - (day - 1) * DAY);
  const thursday = new Date(d.getTime() + (4 - day) * DAY);
  const yearStart = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((thursday.getTime() - yearStart) / DAY + 1) / 7);
  return { week, monday: monday.toISOString().slice(0, 10) };
}

export function buildReportSummary(
  movements: GateMovementRow[],
  containers: ContainerRow[],
  slots: SlotRow[],
  now = new Date(),
  shipmentUpdates: ShipmentUpdateHealth = { pending: 0, failed: 0, blockedByFailed: 0, oldestPendingAt: null },
  /** The share of a box's inside volume the company plans to (as Co-Loading); the table's own when left out. */
  planningShare?: number,
): WarehouseReportSummary {
  const today = todayIso(now);

  // Throughput — the last 8 ISO weeks, oldest first. Weeks and months are counted from today's
  // Prague day (a Monday 00:30 in Prague starts the week, though it is still Sunday in UTC).
  const thisMonday = isoWeek(new Date(`${today}T00:00:00Z`)).monday;
  const throughput = Array.from({ length: 8 }, (_, i) => {
    const start = new Date(Date.parse(`${thisMonday}T00:00:00Z`) - (7 - i) * 7 * DAY);
    const from = start.toISOString().slice(0, 10);
    const to = new Date(start.getTime() + 7 * DAY).toISOString().slice(0, 10);
    const inWeek = (d: string) => !!d && d >= from && d < to;
    return {
      week: `W${isoWeek(start).week}`,
      receivedCbm: round(movements.filter((m) => inWeek(receivedOn(m))).reduce((a, m) => a + m.measureCbm, 0)),
      dispatchedCbm: round(movements.filter((m) => inWeek(dispatchedOn(m))).reduce((a, m) => a + m.measureCbm, 0)),
    };
  });

  // Top customers by volume received this month.
  const month = today.slice(0, 7);
  const receivedThisMonth = movements.filter((m) => receivedOn(m).startsWith(month));
  const monthCbm = receivedThisMonth.reduce((a, m) => a + m.measureCbm, 0);
  const byCustomer = new Map<string, { jobs: number; cbm: number; wm: number }>();
  for (const m of receivedThisMonth) {
    const key = m.customer || "(no customer)";
    const e = byCustomer.get(key) ?? { jobs: 0, cbm: 0, wm: 0 };
    e.jobs += 1;
    e.cbm += m.measureCbm;
    e.wm += wmOf(m);
    byCustomer.set(key, e);
  }
  const topCustomers = [...byCustomer.entries()]
    .sort((a, b) => b[1].cbm - a[1].cbm)
    .slice(0, 5)
    .map(([customer, e]) => ({ customer, jobs: e.jobs, cbm: round(e.cbm), wm: round(e.wm), share: monthCbm ? Math.round((e.cbm / monthCbm) * 100) : 0 }));

  // Monthly summary — this month and the three before it, newest first.
  const [todayYear, todayMonth] = today.split("-").map(Number) as [number, number];
  const monthly: MonthlySummary[] = Array.from({ length: 4 }, (_, i) => {
    const first = new Date(Date.UTC(todayYear, todayMonth - 1 - i, 1));
    const next = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 1));
    const key = first.toISOString().slice(0, 7);
    const received = movements.filter((m) => receivedOn(m).startsWith(key));
    const dispatched = movements.filter((m) => dispatchedOn(m).startsWith(key));
    const firstDay = dayIndex(first.toISOString().slice(0, 10));
    const endDay = Math.min(dayIndex(next.toISOString().slice(0, 10)), dayIndex(today) + 1);
    const yardDays = containers.reduce((a, c) => {
      if (!c.gatedIn) return a;
      const inDay = dayIndex(c.gatedIn);
      const outDay = c.gatedOut ? dayIndex(c.gatedOut) : dayIndex(today) + 1;
      return a + Math.max(0, Math.min(outDay, endDay) - Math.max(inDay, firstDay));
    }, 0);
    return {
      month: key,
      monthToDate: i === 0,
      receipts: received.length,
      cbmIn: round(received.reduce((a, m) => a + m.measureCbm, 0)),
      dispatches: dispatched.length,
      cbmOut: round(dispatched.reduce((a, m) => a + m.measureCbm, 0)),
      consolPositions: received.filter((m) => m.loadType === "Consolidation").length,
      containersLoaded: containers.filter((c) => c.direction === "Loading" && c.gatedOut.startsWith(key)).length,
      fclStuffed: dispatched.filter((m) => m.operationType === "FCL stuffing").length,
      fclStripped: received.filter((m) => m.operationType === "FCL stripping").length,
      yardContainerDays: yardDays,
    };
  });

  // Fill rate of loaded containers by discharge port over the last 90 days.
  const since = addDays(today, -90);
  const byLane = new Map<string, { n: number; cbm: number; cap: number; fill: number; pieces: number }>();
  for (const c of containers) {
    const cap = equipmentCapacityCbm(c.equipment, planningShare);
    const when = c.gatedOut || pragueDate(c.createdAt);
    if (c.direction !== "Loading" || !cap || c.cbm == null || when < since) continue;
    const lane = c.dischargePort || "(no Port of Discharge)";
    const e = byLane.get(lane) ?? { n: 0, cbm: 0, cap: 0, fill: 0, pieces: 0 };
    e.n += 1;
    e.cbm += c.cbm;
    e.cap += cap;
    e.fill += c.cbm / cap;
    e.pieces += c.pieces ?? 0;
    byLane.set(lane, e);
  }
  const lanes: LaneFill[] = [...byLane.entries()]
    .map(([lane, e]) => {
      const fill = Math.round((e.fill / e.n) * 100);
      return {
        lane,
        containers: e.n,
        avgCbm: round(e.cbm / e.n),
        capacityCbm: Math.round(e.cap / e.n),
        fill,
        avgPieces: round(e.pieces / e.n),
        verdict: fill >= 80 ? "Healthy" : fill >= 60 ? "Acceptable" : "Below target",
      };
    })
    .sort((a, b) => a.fill - b.fill);

  // Quality — damage from this year's surveys; on-time from outbound dock slots.
  const year = today.slice(0, 4);
  let surveyedPieces = 0;
  let damagedPieces = 0;
  for (const m of movements) {
    const surveys = m.surveys.filter((s) => pragueDayOf(s.surveyedAt).startsWith(year));
    if (!surveys.length) continue;
    surveyedPieces += m.colli;
    damagedPieces += surveys.reduce((a, s) => a + (s.damaged ?? 0), 0);
  }
  const outbound = slots.filter((s) => s.direction === "OUT" && ["Completed", "Overdue"].includes(s.status));
  const quality = {
    surveyedPieces,
    damagedPieces,
    damageRate: surveyedPieces ? round((damagedPieces / surveyedPieces) * 100, 2) : null,
    onTimeDispatch: outbound.length ? round((outbound.filter((s) => s.status === "Completed").length / outbound.length) * 100) : null,
  };

  // Storage — cargo in the warehouse now, with the same clock as the gate job and positions.
  const running = movements.map((m) => movementStorage(m, now)).filter((s) => s.started && !s.stopped);
  const storage = {
    inWarehouse: running.length,
    expiring: running.filter((s) => s.state === "Expiring").length,
    chargeable: running.filter((s) => s.state === "Chargeable").length,
    estimatedCzk: running.reduce((a, s) => a + s.estimatedCzk, 0),
  };

  return { throughput, topCustomers, monthly, lanes, quality, storage, shipmentUpdates };
}

export const warehouseRecordsService = new WarehouseRecordsService();
