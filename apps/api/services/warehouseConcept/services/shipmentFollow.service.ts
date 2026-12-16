import { sql } from "drizzle-orm";
import log from "encore.dev/log";
import { shipments } from "~encore/clients";
import { gateMovementRepository, overrideClearedWithLine, type GateMovementRow } from "../repositories/gateMovement.repository";
import { shipmentOutboxRepository } from "../repositories/shipmentOutbox.repository";
import { gateMovementTable, type GateMovementRecord } from "../schemas/gateMovement.schema";
import { copiedDangerous, refreshedDangerous, type CopiedDangerous } from "./copiedCargo";
import { CUSTOMS_CLEARED, customsLine, isCustomsStatus, setCustomsLineSql } from "./customs";
import { cleanMrn, copiedMrnFollows } from "./overrideCustoms";
import { clearedBy } from "./customsClearedBy";
import { BL_GATE, blFollowsShipment, blLineDiffers, blLineFromShipment, setBlLineSql, type BlFacts } from "./releaseLines";
import { overrideClearedByLine } from "./releaseProof";
import { partiesChange } from "./gateParties";
import { gateOwnFields } from "./shipmentCopy";
import { gatePartiesService } from "./gateParties.service";
import type { ServiceActor } from "../../../lib/outbox/serviceIdentity";
import { isIsoDate, pragueDate, pragueDayStart } from "./storage";
import { CARRIED_OVER_EVENT, carriedAgainLabel, carryAgain, lastWorkedDay, ownStampDays, withoutGateDays, type CarryAgain, type GateDays } from "./switchOver";
import { warehouseSwitchService } from "./warehouseSwitch.service";
import { customsModeOf } from "./shipmentProcedure";
import type { Shipment } from "./warehouseImport.service";

// Customs follow: the customs status of a gate record linked to a shipment follows the
// shipment (Shipments works it out from its documents). It is read from the shipments service
// when the gate job is opened or refreshed and, for a limited number of records, when the Gate
// Log is listed; a changed status updates the Customs line of the release gates, logged as
// "Customs status from shipment". Released records keep what they were released with.
// Reads use the caller's own access to Shipments; the customs follow cron (no caller) reads as the
// company's service identity. A record whose shipment was deleted in Shipments is not read again.
// The same read also catches a Customer / Customer's PIC that differs from the shipment's (a lost
// shipment-parties-changed event, or a record imported with a name renamed meanwhile): the
// shipment's records then follow it as on the event (gateParties.service), within minutes.

/** A record opened on its own is read again after this long. */
export const FOLLOW_ON_GET_MS = 30_000;
/** Records in the list are read again after this long. */
export const FOLLOW_ON_LIST_MS = 5 * 60_000;
/** Records one list call reads at most (the others wait for the next list). */
export const FOLLOW_LIST_LIMIT = 25;
const PARALLEL = 4;
// The list never waits longer than this for Shipments; slower answers are left for next time.
const BUDGET_MS = 3_000;

const t = gateMovementTable;
// The history event of a position kept after its shipment was deleted (gateAdmin.service).
const SHIPMENT_GONE = "shipmentDeleted";

type Fetched =
  | {
      ok: true;
      customsStatus: string;
      mrn: string;
      bl: BlFacts;
      closingDate: string;
      etaWarehouse: string;
      customer: string;
      customerPic: string;
      jobNumber: string;
      /** The shipment's Warehouse Received / Released days, for the carry-over (Test Council S4-03). */
      warehouseReceivedDate: string;
      warehouseReleasedDate: string;
      /** The shipment as read, for the copies its records follow (shipmentCopy; warehouseImport followShipment). */
      shipment: Shipment;
    }
  | { ok: false; error: string };

// Reads each shipment once, at most PARALLEL at a time, within the time budget. Shipments not
// answered in time are missing from the result.
async function fetchStatuses(shipmentIds: string[], budgetMs: number, authData?: ServiceActor): Promise<Map<string, Fetched>> {
  const out = new Map<string, Fetched>();
  // The dangerous-goods mark of each shipment read, as the import reads it (Test Council S5-04): its tick, or a
  // cargo line naming a UN number or a class. Kept beside the answer (dangerousRead), for followCustoms.
  const marks = new Map<string, CopiedDangerous>();
  const queue = [...shipmentIds];
  const worker = async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      try {
        const { shipment } = await shipments.shipmentGet({ shipmentId: id }, authData ? { authData } : undefined);
        marks.set(id, copiedDangerous(shipment));
        out.set(id, {
          ok: true,
          customsStatus: shipment.customsStatus,
          mrn: shipment.mrn ?? "",
          bl: {
            originalsReceivedDate: shipment.originalsReceivedDate,
            telexReleaseReceivedDate: shipment.telexReleaseReceivedDate,
            deliveryOrderDate: shipment.deliveryOrderDate,
            // What there is to wait for at all: an air waybill or a sea waybill has no originals (Test Council S3-Q5).
            freightMode: shipment.freightMode,
            houseBolType: shipment.houseBolType,
            masterBolType: shipment.masterBolType,
          },
          closingDate: shipment.closingDate ?? "",
          etaWarehouse: shipment.etaWarehouse ?? "",
          customer: shipment.customer ?? "",
          customerPic: shipment.customerPic ?? "",
          jobNumber: shipment.jobNumber ?? "",
          warehouseReceivedDate: shipment.warehouseReceivedDate ?? "",
          warehouseReleasedDate: shipment.warehouseReleasedDate ?? "",
          shipment,
        });
      } catch (err) {
        log.warn(err, "warehouse: shipment not read for the customs follow", { shipmentId: id });
        out.set(id, { ok: false, error: "The shipment could not be read" });
      }
    }
  };
  const all = Promise.all(Array.from({ length: Math.min(PARALLEL, shipmentIds.length) }, worker));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, budgetMs);
  });
  await Promise.race([all, timeout]);
  clearTimeout(timer);
  queue.length = 0; // nothing new starts after the budget
  const read = new Map(out);
  dangerousRead.set(read, new Map(marks));
  return read;
}

// The shipments' dangerous-goods marks that came with one read of fetchStatuses, by the answer it gave (S5-04).
const dangerousRead = new WeakMap<Map<string, Fetched>, Map<string, CopiedDangerous>>();

type ShipmentGateRead = Promise<[{ received: string[]; released: string[] }, GateMovementRow[]]>;

/**
 * The days this gate gave the shipment itself, as record `m`'s carry-over must leave them (review of Test Council
 * system-26): what the gate's outbox wrote to it, and the days its other records stand stamped on here - a split
 * pick-up's first truck released, the second still on the floor. Read once per shipment of one follow (`reads`).
 */
async function gateDaysFor(companyId: string, m: GateMovementRow, reads: Map<string, ShipmentGateRead>): Promise<GateDays> {
  const shipmentId = m.shipmentId!;
  let read = reads.get(shipmentId);
  if (!read) {
    read = Promise.all([shipmentOutboxRepository.gateDaysOf(companyId, shipmentId), gateMovementRepository.listForShipments([shipmentId], companyId)]);
    reads.set(shipmentId, read);
  }
  const [outbox, records] = await read;
  const stamped = records.filter((r) => r.id !== m.id).map((r) => ownStampDays(r, pragueDate));
  return {
    received: [...outbox.received, ...stamped.map((d) => d.received).filter(Boolean)],
    released: [...outbox.released, ...stamped.map((d) => d.released).filter(Boolean)],
  };
}

/**
 * What record `m` still takes from its shipment (switchOver carryAgain), the gate's own days of the shipment left
 * out; null when nothing - also when those days could not be read: nothing is carried on a guess, the next
 * follow asks again.
 */
async function carryFor(companyId: string, m: GateMovementRow, receivedDay: string, f: { warehouseReceivedDate: string; warehouseReleasedDate: string }, reads: Map<string, ShipmentGateRead>): Promise<CarryAgain | null> {
  const position = { receivedDay, events: m.events, lastWorkedDay: lastWorkedDay(m.events, pragueDate) };
  if (!carryAgain(position, f)) return null;
  try {
    return carryAgain(position, withoutGateDays(f, await gateDaysFor(companyId, m, reads)));
  } catch (err) {
    log.warn(err, "warehouse: the gate's own days of the shipment could not be read; nothing is carried over now", { movementId: m.id, shipmentId: m.shipmentId });
    return null;
  }
}

/**
 * The records a list call (and the cron) reads now: the ones followCustoms would pick with the
 * list's age and limit, chosen in SQL - not every record of the company loaded to keep 25.
 */
export function dueForListFollow(companyId: string, now = new Date()): Promise<GateMovementRow[]> {
  return gateMovementRepository.dueForShipmentFollow(companyId, {
    checkedBefore: new Date(now.getTime() - FOLLOW_ON_LIST_MS),
    limit: FOLLOW_LIST_LIMIT,
    goneEvent: SHIPMENT_GONE,
  });
}

/** A catch-up of every record reads at most this many (rounds of FOLLOW_LIST_LIMIT). */
export const FOLLOW_ALL_MAX = 2_000;
/** How many held records a catch-up names. */
export const FOLLOW_ALL_HELD_LIST = 100;

export interface FollowAllResult {
  /** Linked open records read from their shipments now. */
  read: number;
  /** Of those, how many changed. */
  changed: number;
  /** Records whose shipment did not answer: they are read again on the 5-minute run. */
  notRead: number;
  /** More records were due than one catch-up reads: run it again. */
  more: boolean;
}

/**
 * The catch-up after a deploy (Test Council S3-Q4, answer (b)): every linked open record of the company reads
 * its shipment now, as the service identity - not 25 records every 5 minutes, which left a hub with 300 open
 * records an hour behind (cleared cargo reading Customs Pending, hand-ticked B/L lines not yet set back).
 * Round after round of the records not read since the catch-up began; a record whose shipment does not answer
 * is marked read for now, so the rounds move on (the 5-minute run takes it up again).
 */
export async function followAll(companyId: string, authData: ServiceActor, onChanged: (ids: string[]) => Promise<void>): Promise<FollowAllResult> {
  const began = new Date();
  const out: FollowAllResult = { read: 0, changed: 0, notRead: 0, more: false };
  for (let done = 0; done < FOLLOW_ALL_MAX; ) {
    const rows = await gateMovementRepository.dueForShipmentFollow(companyId, { checkedBefore: began, limit: FOLLOW_LIST_LIMIT, goneEvent: SHIPMENT_GONE });
    if (!rows.length) return out;
    const notRead = new Set<string>();
    const changed = await followCustoms(rows, companyId, { maxAgeMs: 0, limit: FOLLOW_LIST_LIMIT, force: true, authData, budgetMs: 10_000, notRead });
    await onChanged([...changed.keys()]);
    if (notRead.size) await gateMovementRepository.markShipmentChecked([...notRead], companyId, new Date());
    out.read += rows.length - notRead.size;
    out.changed += changed.size;
    out.notRead += notRead.size;
    done += rows.length;
  }
  out.more = true;
  return out;
}

/**
 * Brings the customs status of linked, unreleased records up to date with their shipments.
 * Only records not read within `maxAgeMs` (all of them with `force`), at most `limit`.
 * `releasedToo` (the record opened on its own): a released or departed record still follows its
 * job's number, and only that - a job renumbered after the release (mock council S11-6).
 * Returns the records it changed, as stored now. `notRead`: filled with the ids of the records due
 * whose shipment could not be read now.
 */
export async function followCustoms(
  rows: GateMovementRow[],
  companyId: string,
  opts: { maxAgeMs: number; limit: number; force?: boolean; budgetMs?: number; authData?: ServiceActor; releasedToo?: boolean; notRead?: Set<string> },
): Promise<Map<string, GateMovementRecord>> {
  const changed = new Map<string, GateMovementRecord>();
  const now = Date.now();
  const due = rows
    .filter((m) => m.shipmentId && (opts.releasedToo || (!m.impRelease && !m.leftAt)) && !m.events.some((e) => e.kind === SHIPMENT_GONE))
    .filter((m) => opts.force || !m.shipmentCheckedAt || now - m.shipmentCheckedAt.getTime() >= opts.maxAgeMs)
    .sort((a, b) => (a.shipmentCheckedAt?.getTime() ?? 0) - (b.shipmentCheckedAt?.getTime() ?? 0))
    .slice(0, opts.limit);
  if (!due.length) return changed;

  const fetched = await fetchStatuses([...new Set(due.map((m) => m.shipmentId!))], opts.budgetMs ?? BUDGET_MS, opts.authData);
  const at = new Date();
  // The carry-over is kept up to date only for a company set to Warehouse Concept - its cut-over day
  // to come or come (Test Council S4-03). A company on Live keeps its prototype records as they are.
  const carriesOver = (await warehouseSwitchService.of(companyId)).mode === "concept";
  const checkedOnly: string[] = [];
  const partiesFollowed = new Set<string>();
  const gateReads = new Map<string, ShipmentGateRead>();
  for (const m of due) {
    const f = fetched.get(m.shipmentId!);
    // `notRead` (the caller's): the records whose shipment did not answer - in time, or at all (Test Council S3-Q6).
    if (!f || !f.ok) opts.notRead?.add(m.id);
    if (!f) continue; // not answered in time: read again next time
    // The shipment's customs procedure as read, kept for the "differs from shipment" mark (mock test WHC-2420): the
    // one-record read answers it from the row, not from a live call. Only when it changed; no History line. Bookkeeping,
    // not a change of the record: it is not among the records changed (the catch-up's count, the stock re-sync, the
    // list's reload), or the first follow after it came would report every linked record as changed.
    if (f.ok) {
      const mode = customsModeOf(f.shipment.customsProcedure);
      if (mode !== m.shipmentCustomsMode) {
        const row = await gateMovementRepository.setShipmentCustomsMode(m.id, companyId, mode);
        if (row) m.shipmentCustomsMode = row.shipmentCustomsMode;
      }
    }
    const settled = !!m.impRelease || !!m.leftAt;
    // Other names than the shipment's: its records follow it (read again under the shipment's
    // turn, so this read being older than an event applied meanwhile does no harm). Once per shipment.
    // A name the warehouse typed itself differs on purpose: it is no reason to follow.
    if (f.ok && !settled && !partiesFollowed.has(m.shipmentId!) && partiesChange(m, { customer: f.customer, customerContact: f.customerPic }, gateOwnFields(m.events))) {
      partiesFollowed.add(m.shipmentId!);
      try {
        const { changed: rows } = await gatePartiesService.follow(companyId, m.shipmentId!, opts.authData);
        for (const row of rows) changed.set(row.id, row);
      } catch (err) {
        log.warn(err, "warehouse: gate records not brought up to date with their shipment's customer", { shipmentId: m.shipmentId });
      }
    }
    // The job's number comes with it: Shipments renumbers a job as it is filled in (CZ → CZLCL,
    // CZ → CZPROJECT), and a record kept the number it was imported with (user council c8).
    // Only while the record still holds the number read, so an older read never undoes a newer one.
    if (f.ok && f.jobNumber && f.jobNumber !== m.jobNumber) {
      const row = await gateMovementRepository.conditionalUpdate(
        m.id,
        companyId,
        { jobNumber: f.jobNumber, shipmentCheckedAt: at },
        [{ kind: "jobNumberFromShipment", label: `Job number from shipment: ${f.jobNumber}`, at: at.toISOString(), by: "Shipments", detail: `was ${m.jobNumber || "none"}` }],
        sql`${t.jobNumber} = ${m.jobNumber}`,
      );
      if (row) {
        changed.set(m.id, row);
        m.jobNumber = row.jobNumber;
      }
    }
    // A released or departed record takes nothing else from its shipment.
    if (settled) {
      if (!changed.has(m.id)) checkedOnly.push(m.id);
      continue;
    }
    // What the live Warehouse did since the position was brought in (Test Council S4-03): its received
    // day is taken in as the import takes it, and cargo it released meanwhile is no longer shown here.
    // A day the gate gave the shipment itself - through another record of it above all - is not the live Warehouse's.
    if (f.ok && carriesOver) {
      const outbound = m.visit === "výdej";
      const receivedDay = outbound ? (isIsoDate(m.loadInDate) ? m.loadInDate : "") : m.gateIn ? pragueDate(m.gateIn) : "";
      const carry = await carryFor(companyId, m, receivedDay, f, gateReads);
      if (carry) {
        const received = carry.received ? (outbound ? { loadInDate: carry.received } : { gateIn: pragueDayStart(carry.received) }) : {};
        const leftAt = carry.released ? pragueDayStart(carry.released) : null;
        const row = await gateMovementRepository.conditionalUpdate(
          m.id,
          companyId,
          {
            ...received,
            // Released by the live Warehouse: the record reads as left on that day, so its storage clock
            // stops there and its stock line closes. Nothing is written back to the shipment.
            ...(leftAt ? { impRelease: leftAt, gateOut: sql`COALESCE(${t.gateOut}, ${leftAt.toISOString()}::timestamptz)`, status: "Released" } : { status: "In Warehouse" }),
            shipmentCheckedAt: at,
          },
          [
            {
              kind: CARRIED_OVER_EVENT,
              label: carriedAgainLabel(carry),
              at: at.toISOString(),
              by: "Shipments",
              detail: carry.worked
                ? "The shipment's Warehouse Released day was set in the live Warehouse while the company worked there again — nothing is left here to release"
                : leftAt
                ? "The shipment's Warehouse Released day was set in the live Warehouse after this position was brought in — nothing is left here to release"
                : "The shipment's Warehouse Received day was set in the live Warehouse after this position was brought in — count the cargo and note its location",
            },
          ],
          // Only the record as it was read: a stamp or a receipt made here meanwhile stands.
          // A position worked here before (review B-M1) may hold its own receipt; the History's length still guards it.
          carry.worked
            ? sql`${t.impRelease} IS NULL AND ${t.leftAt} IS NULL AND jsonb_array_length(${t.events}) = ${m.events.length}`
            : sql`${t.impRelease} IS NULL AND ${t.leftAt} IS NULL AND ${t.receivedAt} IS NULL AND jsonb_array_length(${t.events}) = ${m.events.length}`,
        );
        if (row) {
          changed.set(m.id, row);
          if (leftAt) continue; // left: it takes nothing else from its shipment
          Object.assign(m, { loadInDate: row.loadInDate, gateIn: row.gateIn, status: row.status, events: row.events });
        }
      }
    }
    // The shipment's ETA Warehouse/HUB comes with it too ("Expected today" goes by it): a record
    // imported before it was kept, or whose change from Shipments went missing, catches up here.
    // Only while the record still holds the date read: a change Shipments pushed meanwhile is newer
    // than this read of the shipment and is not written over with the older one.
    if (f.ok && f.etaWarehouse !== m.etaWarehouse) {
      const row = await gateMovementRepository.conditionalUpdate(
        m.id,
        companyId,
        { etaWarehouse: f.etaWarehouse, shipmentCheckedAt: at },
        [{ kind: "etaWarehouseFromShipment", label: `ETA warehouse from shipment: ${f.etaWarehouse || "none"}`, at: at.toISOString(), by: "Shipments", detail: `was ${m.etaWarehouse || "none"}` }],
        sql`${t.etaWarehouse} = ${m.etaWarehouse} AND ${t.impRelease} IS NULL`,
      );
      if (row) {
        changed.set(m.id, row);
        m.etaWarehouse = row.etaWarehouse;
      }
    }
    // Dangerous goods declared in Shipments after the import (Test Council S5-04: the DGD often comes after the
    // cargo, and the mark came over only on a manual "Refresh from shipment" - the stuffing plan and the phones
    // showed a DG house as any other). The shipment's mark turns the record's on and brings its UN numbers; it
    // never takes a mark off (refreshedDangerous): one the warehouse set from the labels stays.
    const declared = f.ok ? dangerousRead.get(fetched)?.get(m.shipmentId!) : undefined;
    const dg = declared ? refreshedDangerous(m, declared) : null;
    if (dg) {
      const row = await gateMovementRepository.conditionalUpdate(
        m.id,
        companyId,
        { dangerousGoods: true, unNumber: dg.unNumber, shipmentCheckedAt: at },
        [{ kind: "dangerousFromShipment", label: `Dangerous goods from shipment: ${dg.unNumber || "no UN number named"}`, at: at.toISOString(), by: "Shipments", detail: `was ${m.dangerousGoods === true ? `Yes ${m.unNumber || ""}`.trim() : "not marked"}` }],
        sql`${t.impRelease} IS NULL AND ${t.leftAt} IS NULL`,
      );
      if (row) {
        changed.set(m.id, row);
        m.dangerousGoods = row.dangerousGoods;
        m.unNumber = row.unNumber;
      }
    }
    // The B/L line of an import record follows the shipment's originals / telex release / delivery
    // order days (Owl Council 2, W4): any of them passes it, none holds it - also one ticked by hand before.
    if (f.ok && blFollowsShipment(m)) {
      const line = blLineFromShipment(f.bl);
      if (blLineDiffers(m.releaseGates.find((x) => x.g === BL_GATE), line)) {
        const followed = { kind: "blFromShipment", label: `${BL_GATE} from shipment: ${line.s === "OK" ? "OK" : "back to Pending"}`, at: at.toISOString(), by: "Shipments", detail: line.note };
        // Back to Pending: a one-manager override given while the line stood OK no longer covers it (review of Test
        // Council system-26) - it is cleared and logged, as a new exception clears one.
        const fallsBack = line.s === "OK" ? null : overrideClearedWithLine(BL_GATE, [followed], overrideClearedByLine(BL_GATE, followed.at, followed.by));
        const row = await gateMovementRepository.conditionalUpdate(
          m.id,
          companyId,
          { releaseGates: setBlLineSql(line), shipmentCheckedAt: at, ...(fallsBack ? { overridden: fallsBack.overridden } : {}) },
          fallsBack ? fallsBack.events : [followed],
          sql`${t.impRelease} IS NULL`,
        );
        if (row) {
          changed.set(m.id, row);
          m.releaseGates = row.releaseGates;
          m.overridden = row.overridden;
        }
      }
    }
    // Cleared in Shipments, with the declaration's MRN on the shipment: outbound cargo's release MRN
    // is taken from it while none is recorded here, with the name behind "cleared" (Owl Council 2,
    // C3: the Customs line of cleared cargo waits for that MRN). One already recorded here is kept.
    // Export cargo the same (Owl Council 2, C5): the declaration's MRN is its export MRN, checked at the container gate-out.
    // An MRN copied before follows a corrected one (Test Council S3-03: after a re-declaration the gate kept the
    // old number); one recorded at the gate is never written over.
    if (f.ok && (m.visit === "výdej" || m.handling === "Export") && copiedMrnFollows(m, f.mrn) && f.customsStatus === CUSTOMS_CLEARED) {
      const mrn = cleanMrn(f.mrn);
      const was = cleanMrn(m.departureMrn);
      const by = await clearedBy(m.shipmentId!, opts.authData);
      const row = await gateMovementRepository.conditionalUpdate(
        m.id,
        companyId,
        { departureMrn: mrn, departureMrnBy: by, shipmentCheckedAt: at },
        [{ kind: "customsFromShipment", label: `${m.visit === "výdej" ? "Release" : "Export"} MRN from shipment: ${mrn}`, at: at.toISOString(), by: "Shipments", detail: was ? `was ${was} · cleared by ${by}` : `cleared by ${by}` }],
        // Still the MRN read (none, or the copy): one recorded at the gate meanwhile stays.
        sql`${t.departureMrn} = ${m.departureMrn} AND ${t.departureMrnBy} = ${m.departureMrnBy} AND ${t.impRelease} IS NULL`,
      );
      if (row) {
        changed.set(m.id, row);
        m.departureMrn = row.departureMrn;
      }
    }
    // A declaration cancelled and lodged again (Test Council S5-15) is the same case: the block above follows the new MRN.
    // The shipment's closing date (cargo cut-off) comes with it: the stuffing plan is measured on it.
    if (f.ok && f.closingDate !== m.closingDate && (!isCustomsStatus(f.customsStatus) || f.customsStatus === m.customsStatus)) {
      const row = await gateMovementRepository.conditionalUpdate(
        m.id,
        companyId,
        { closingDate: f.closingDate, shipmentCheckedAt: at },
        [{ kind: "closingFromShipment", label: `Closing date from shipment: ${f.closingDate || "none"}`, at: at.toISOString(), by: "Shipments", detail: `was ${m.closingDate || "none"}` }],
        sql`${t.impRelease} IS NULL`,
      );
      if (row) changed.set(m.id, row);
      else checkedOnly.push(m.id);
      continue;
    }
    if (!f.ok || !isCustomsStatus(f.customsStatus) || f.customsStatus === m.customsStatus) {
      checkedOnly.push(m.id);
      continue;
    }
    // Only while the status is still the one read and the record is not released, so a change
    // made at the gate meanwhile is not overwritten blindly.
    const row = await gateMovementRepository.conditionalUpdate(
      m.id,
      companyId,
      { customsStatus: f.customsStatus, releaseGates: setCustomsLineSql(customsLine(f.customsStatus)), shipmentCheckedAt: at, closingDate: f.closingDate },
      [{ kind: "customsFromShipment", label: `Customs status from shipment: ${f.customsStatus}`, at: at.toISOString(), by: "Shipments", detail: `was ${m.customsStatus}` }],
      sql`${t.customsStatus} = ${m.customsStatus} AND ${t.impRelease} IS NULL`,
    );
    if (row) changed.set(m.id, row);
    else checkedOnly.push(m.id);
  }
  // The rest of the shipment's copies (owner, 9 Dec 2026: freight mode, Load Type, cargo, places, dates, vessel,
  // container, B/L numbers): taken as "Refresh from shipment" takes them, but never over what the warehouse typed
  // itself, and only on a record not settled (shipmentCopy). Read here, so imported lazily: warehouseImport
  // reads this module's callers.
  const followed = due.filter((m) => !m.impRelease && !m.leftAt && fetched.get(m.shipmentId!)?.ok);
  if (followed.length) {
    const { warehouseImportService } = await import("./warehouseImport.service");
    for (const m of followed) {
      const f = fetched.get(m.shipmentId!);
      if (!f?.ok) continue;
      try {
        const row = await warehouseImportService.followShipment(m.id, companyId, f.shipment);
        if (row) changed.set(m.id, row);
      } catch (err) {
        log.warn(err, "warehouse: a record did not follow its shipment", { movementId: m.id });
      }
    }
  }
  try {
    await gateMovementRepository.markShipmentChecked(checkedOnly, companyId, at);
  } catch (err) {
    log.warn("warehouse: could not record the customs follow check", { error: String(err) });
  }
  return changed;
}
