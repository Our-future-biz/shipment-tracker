import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { shipments } from "~encore/clients";
import { serviceActor } from "../../../lib/outbox/serviceIdentity";
import { inTx } from "../db/db";
import { retentionRepository } from "../repositories/retention.repository";
import { truckingOutboxRepository } from "../repositories/truckingOutbox.repository";
import type { RetentionRun } from "../interfaces/interfaces";
import { requireManager } from "../lib/roles";
import { userName } from "../lib/users";
import { CLAIM_KEPT_MONTHS, CONTACTS_KEPT_MONTHS, PORTAL_IP_KEPT_MONTHS, SENT_UPDATES_KEPT_MONTHS, avizaceWithoutContact, monthsBefore, returnedWithoutContact, scrubbedAdviceText, scrubbedPayload, withoutContact } from "../lib/retention";
import type { ContactRow } from "../repositories/retention.repository";

// The retention job (Owl Council 3, C9 · D29 (a)): once a day (crons/truckingRetention) - and when a
// manager presses "Clear now" in Settings - it takes out what is past its period:
//  - stop contacts, the delivery notice's contact and a returned booking's consignee contact of bookings
//    finished 12 months ago, with their copies in the history and in the delivery notice sent to the job's timeline;
//    kept while a delivery exception or a claim of the job is open, and 12 months after it was closed (Owl Council 4, K24);
//  - the driver's name and phone of trips done with 12 months ago, and in their history;
//  - the IP address and browser of portal logins 6 months old;
//  - the updates sent to the jobs 12 months ago (Owl Council 4, K34).
// Documents (orders, CMR, PODs, invoices) are kept 10 years and are never touched here.

const BATCH = 200;
const UPDATES_BATCH = 5_000;
/** The most jobs one call asks about */
const JOBS_ASKED = 500;

type Counts = Omit<RetentionRun, "at" | "by">;
const zero = (): Required<Counts> => ({ consignments: 0, trips: 0, events: 0, sessions: 0, updates: 0 });

/** Of these jobs, those with a claim in their claims file open, or closed since `since`. */
async function jobsWithClaims(companyId: string, jobs: string[], since: Date): Promise<string[]> {
  if (!jobs.length) return [];
  const authData = await serviceActor(companyId);
  const held: string[] = [];
  for (let i = 0; i < jobs.length; i += JOBS_ASKED) {
    held.push(...(await shipments._internalOpenClaims({ shipmentIds: jobs.slice(i, i + JOBS_ASKED), closedSince: since.toISOString() }, { authData })).shipmentIds);
  }
  return held;
}

/** A booking's row without its stop contacts, the delivery notice's contact and the consignee's contact a return keeps. */
const withoutContacts = (r: ContactRow): ContactRow => ({
  id: r.id,
  pickup: withoutContact(r.pickup),
  delivery: withoutContact(r.delivery),
  avizace: avizaceWithoutContact(r.avizace),
  returned: returnedWithoutContact(r.returned),
});

/**
 * Clears what is past its period - for one company (a manager's "Clear now"), or company by company for every company
 * with Trucking data (the daily job) - and records each company's run in its own table (trucking_retention_run), so a
 * company that never saved its settings has its run too. Every read and write is the
 * company's own. In the daily job a company that fails is logged, added to `missed`, and the next one is cleared all the same.
 * One whose claims were not read has the rest cleared, but its bookings wait: that is no run of it, so none is recorded
 * (its Settings keep the last full run) and it is missed.
 */
export async function clearPersonalData(now: Date = new Date(), only: string | null = null, by = "the daily job", missed: string[] = []): Promise<Map<string, RetentionRun>> {
  const cut = monthsBefore(now, CONTACTS_KEPT_MONTHS);
  const keepSince = monthsBefore(now, CLAIM_KEPT_MONTHS);
  const runs = new Map<string, RetentionRun>();
  for (const companyId of only ? [only] : await retentionRepository.companiesWithData()) {
    const n = zero();
    let heldJobs: string[] | null = null;
    try {
      heldJobs = await jobsWithClaims(companyId, await retentionRepository.jobsToClear(companyId, cut, keepSince), keepSince).catch((err: unknown) => {
        if (only) throw APIError.unavailable("The claims of the jobs could not be read, so nothing was cleared: try again later");
        log.warn(err, "trucking retention: the claims were not read, the bookings wait for the next run", { companyId });
        missed.push(companyId);
        return null;
      });
      // Bookings, a batch at a time (each batch in one transaction with its history). A booking the job has cleared is
      // read again only when a contact was typed into it since, so the batches end.
      while (heldJobs) {
        const rows = await retentionRepository.consignmentsToClear(companyId, { cut, keepSince, heldJobs }, BATCH);
        if (!rows.length) break;
        const ids = rows.map((r) => r.id);
        await inTx(async (tx) => {
          await retentionRepository.allowHistoryScrub(tx);
          // Read again under a lock: what is written back is the stop as it stands now (Test Council S10-10).
          for (const r of await retentionRepository.lockContacts(tx, companyId, ids)) {
            await retentionRepository.clearConsignment(tx, companyId, withoutContacts(r), now);
            n.consignments++;
          }
          // Their history always: a booking whose stops hold no contact (one typed out by hand) may still have it there.
          for (const ev of await retentionRepository.eventsOf(tx, companyId, ids, [])) {
            const next = scrubbedPayload(ev.kind, ev.payload);
            if (next) {
              await retentionRepository.rewriteEvent(tx, companyId, ev.id, next);
              n.events++;
            }
          }
          for (const a of await retentionRepository.sentAdvice(tx, companyId, ids)) {
            const text = scrubbedAdviceText(a.payload.text);
            if (text !== null) await retentionRepository.rewriteAdvice(tx, companyId, a.id, { ...a.payload, text }, now);
          }
        });
        if (rows.length < BATCH) break;
      }

      // Trips, after their bookings (a trip is done with once they are).
      for (;;) {
        const trips = await retentionRepository.tripsWithDriver(companyId, cut, keepSince, BATCH);
        if (!trips.length) break;
        await inTx(async (tx) => {
          await retentionRepository.allowHistoryScrub(tx);
          // In id order, as every transaction takes several rows of one kind (services/lockOrder.ts; Review 4, B lock
          // minor 3). The read hands them over so; sorted here too, so the order does not hang on that read.
          for (const trip of [...trips].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
            await retentionRepository.clearTrip(tx, companyId, trip.id, now);
            n.trips++;
          }
          for (const ev of await retentionRepository.eventsOf(tx, companyId, [], trips.map((x) => x.id))) {
            const next = scrubbedPayload(ev.kind, ev.payload);
            if (next) {
              await retentionRepository.rewriteEvent(tx, companyId, ev.id, next);
              n.events++;
            }
          }
        });
        if (trips.length < BATCH) break;
      }

      for (;;) {
        const removed = await truckingOutboxRepository.removeSent(companyId, monthsBefore(now, SENT_UPDATES_KEPT_MONTHS), UPDATES_BATCH);
        n.updates += removed;
        if (removed < UPDATES_BATCH) break;
      }

      n.sessions += await retentionRepository.clearSessions(companyId, monthsBefore(now, PORTAL_IP_KEPT_MONTHS));
    } catch (err) {
      // A manager's "Clear now" says what went wrong; the daily job goes on with the next company.
      if (only) throw err;
      log.error(err, "trucking retention: a company's personal data could not be cleared", { companyId, ...n });
      missed.push(companyId);
      continue;
    }
    if (!heldJobs) {
      log.warn("trucking retention: the run is not recorded, the bookings were not cleared", { companyId, ...n });
      continue;
    }
    const run: RetentionRun = { at: now.toISOString(), by, ...n };
    await retentionRepository.recordRun(companyId, run);
    runs.set(companyId, run);
  }
  return runs;
}

/** A manager's "Clear now" in Trucking Settings: the same job for the company alone. */
export async function clearNow(companyId: string, userId: string, role: string, now: Date = new Date()): Promise<RetentionRun> {
  requireManager(role, "clear old personal data");
  const by = await userName(userId);
  const runs = await clearPersonalData(now, companyId, by);
  return runs.get(companyId) ?? { at: now.toISOString(), by, ...zero() };
}
