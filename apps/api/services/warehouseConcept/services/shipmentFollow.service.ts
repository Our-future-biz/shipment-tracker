import { sql } from "drizzle-orm";
import log from "encore.dev/log";
import { shipments } from "~encore/clients";
import { gateMovementRepository, type GateMovementRow } from "../repositories/gateMovement.repository";
import { gateMovementTable, type GateMovementRecord } from "../schemas/gateMovement.schema";
import { CUSTOMS_CLEARED, customsLine, isCustomsStatus, setCustomsLineSql } from "./customs";
import { cleanMrn, validMrn } from "./overrideCustoms";
import { BL_GATE, blFollowsShipment, blLineDiffers, blLineFromShipment, setBlLineSql, type BlFacts } from "./releaseLines";
import { partiesChange } from "./gateParties";
import { gatePartiesService } from "./gateParties.service";
import type { ServiceActor } from "../../../lib/outbox/serviceIdentity";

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
  | { ok: true; customsStatus: string; mrn: string; bl: BlFacts; closingDate: string; etaWarehouse: string; customer: string; customerPic: string; jobNumber: string }
  | { ok: false; error: string };

// Reads each shipment once, at most PARALLEL at a time, within the time budget. Shipments not
// answered in time are missing from the result.
async function fetchStatuses(shipmentIds: string[], budgetMs: number, authData?: ServiceActor): Promise<Map<string, Fetched>> {
  const out = new Map<string, Fetched>();
  const queue = [...shipmentIds];
  const worker = async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      try {
        const { shipment } = await shipments.shipmentGet({ shipmentId: id }, authData ? { authData } : undefined);
        out.set(id, {
          ok: true,
          customsStatus: shipment.customsStatus,
          mrn: shipment.mrn ?? "",
          bl: { originalsReceivedDate: shipment.originalsReceivedDate, telexReleaseReceivedDate: shipment.telexReleaseReceivedDate, deliveryOrderDate: shipment.deliveryOrderDate },
          closingDate: shipment.closingDate ?? "",
          etaWarehouse: shipment.etaWarehouse ?? "",
          customer: shipment.customer ?? "",
          customerPic: shipment.customerPic ?? "",
          jobNumber: shipment.jobNumber ?? "",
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
  return new Map(out);
}

// Who set the shipment to cleared, as the Customs line names them; "Shipments" when its history does not say.
async function clearedBy(shipmentId: string, authData?: ServiceActor): Promise<string> {
  try {
    const { name } = await shipments._internalCustomsClearedBy({ shipmentId }, authData ? { authData } : undefined);
    return name ? `${name} (Shipments)` : "Shipments";
  } catch (err) {
    log.warn(err, "warehouse: who cleared the shipment could not be read", { shipmentId });
    return "Shipments";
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

/**
 * Brings the customs status of linked, unreleased records up to date with their shipments.
 * Only records not read within `maxAgeMs` (all of them with `force`), at most `limit`.
 * `releasedToo` (the record opened on its own): a released or departed record still follows its
 * job's number, and only that - a job renumbered after the release (mock council S11-6).
 * Returns the records it changed, as stored now.
 */
export async function followCustoms(
  rows: GateMovementRow[],
  companyId: string,
  opts: { maxAgeMs: number; limit: number; force?: boolean; budgetMs?: number; authData?: ServiceActor; releasedToo?: boolean },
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
  const checkedOnly: string[] = [];
  const partiesFollowed = new Set<string>();
  for (const m of due) {
    const f = fetched.get(m.shipmentId!);
    if (!f) continue; // not answered in time: read again next time
    const settled = !!m.impRelease || !!m.leftAt;
    // Other names than the shipment's: its records follow it (read again under the shipment's
    // turn, so this read being older than an event applied meanwhile does no harm). Once per shipment.
    if (f.ok && !settled && !partiesFollowed.has(m.shipmentId!) && partiesChange(m, { customer: f.customer, customerContact: f.customerPic })) {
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
    // The B/L line of an import record follows the shipment's originals / telex release / delivery
    // order days (Owl Council 2, W4): any of them passes it, none holds it - also one ticked by hand before.
    if (f.ok && blFollowsShipment(m)) {
      const line = blLineFromShipment(f.bl);
      if (blLineDiffers(m.releaseGates.find((x) => x.g === BL_GATE), line)) {
        const row = await gateMovementRepository.conditionalUpdate(
          m.id,
          companyId,
          { releaseGates: setBlLineSql(line), shipmentCheckedAt: at },
          [{ kind: "blFromShipment", label: `${BL_GATE} from shipment: ${line.s === "OK" ? "OK" : "back to Pending"}`, at: at.toISOString(), by: "Shipments", detail: line.note }],
          sql`${t.impRelease} IS NULL`,
        );
        if (row) {
          changed.set(m.id, row);
          m.releaseGates = row.releaseGates;
        }
      }
    }
    // Cleared in Shipments, with the declaration's MRN on the shipment: outbound cargo's release MRN
    // is taken from it while none is recorded here, with the name behind "cleared" (Owl Council 2,
    // C3: the Customs line of cleared cargo waits for that MRN). One already recorded here is kept.
    // Export cargo the same (Owl Council 2, C5): the declaration's MRN is its export MRN, checked at the container gate-out.
    if (f.ok && (m.visit === "výdej" || m.handling === "Export") && !cleanMrn(m.departureMrn) && f.customsStatus === CUSTOMS_CLEARED && validMrn(f.mrn)) {
      const mrn = cleanMrn(f.mrn);
      const by = await clearedBy(m.shipmentId!, opts.authData);
      const row = await gateMovementRepository.conditionalUpdate(
        m.id,
        companyId,
        { departureMrn: mrn, departureMrnBy: by, shipmentCheckedAt: at },
        [{ kind: "customsFromShipment", label: `${m.visit === "výdej" ? "Release" : "Export"} MRN from shipment: ${mrn}`, at: at.toISOString(), by: "Shipments", detail: `cleared by ${by}` }],
        sql`${t.departureMrn} = '' AND ${t.impRelease} IS NULL`,
      );
      if (row) {
        changed.set(m.id, row);
        m.departureMrn = row.departureMrn;
      }
    }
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
  try {
    await gateMovementRepository.markShipmentChecked(checkedOnly, companyId, at);
  } catch (err) {
    log.warn("warehouse: could not record the customs follow check", { error: String(err) });
  }
  return changed;
}
