import { inTx } from "../db/db";
import { retentionRepository } from "../repositories/retention.repository";
import type { RetentionRun } from "../interfaces/interfaces";
import { requireManager } from "../lib/roles";
import { userName } from "../lib/users";
import {
  CONTACTS_KEPT_MONTHS,
  PORTAL_IP_KEPT_MONTHS,
  avizaceWithoutContact,
  monthsBefore,
  scrubbedAdviceText,
  scrubbedPayload,
  withoutContact,
} from "../lib/retention";

// The retention job (Owl Council 3, C9 · D29 (a)): once a day (crons/truckingRetention) - and when a
// manager presses "Clear now" in Settings - it takes out what is past its period:
//  - stop contacts and the delivery notice's contact of bookings finished 12 months ago, with their
//    copies in the history and in the delivery notice sent to the job's timeline;
//  - the driver's name and phone of trips done with 12 months ago, and in their history;
//  - the IP address and browser of portal logins 6 months old.
// Documents (orders, CMR, PODs, invoices) are kept 10 years and are never touched here.

const BATCH = 200;

type Counts = Omit<RetentionRun, "at" | "by">;
const zero = (): Counts => ({ consignments: 0, trips: 0, events: 0, sessions: 0 });

/** Clears what is past its period, for one company or (the daily job) every company; the run is recorded per company. */
export async function clearPersonalData(now: Date = new Date(), companyId: string | null = null, by = "the daily job"): Promise<Map<string, RetentionRun>> {
  const cut = monthsBefore(now, CONTACTS_KEPT_MONTHS);
  const counts = new Map<string, Counts>();
  const of = (cid: string) => counts.get(cid) ?? counts.set(cid, zero()).get(cid)!;

  // Bookings, a batch at a time (each batch in one transaction with its history).
  for (;;) {
    const rows = await retentionRepository.consignmentsWithContacts(cut, companyId, BATCH);
    if (!rows.length) break;
    await inTx(async (tx) => {
      await retentionRepository.allowHistoryScrub(tx);
      // Read again under a lock: what is written back is the stop as it stands now (Test Council S10-10).
      for (const r of await retentionRepository.lockContacts(tx, rows.map((x) => x.id))) {
        await retentionRepository.clearConsignment(tx, { id: r.id, pickup: withoutContact(r.pickup), delivery: withoutContact(r.delivery), avizace: avizaceWithoutContact(r.avizace) }, now);
        of(r.companyId).consignments++;
      }
      for (const ev of await retentionRepository.eventsOf(tx, rows.map((r) => r.id), [])) {
        const next = scrubbedPayload(ev.kind, ev.payload);
        if (next) {
          await retentionRepository.rewriteEvent(tx, ev.id, next);
          of(ev.companyId).events++;
        }
      }
      for (const a of await retentionRepository.sentAdvice(tx, rows.map((r) => r.id))) {
        const text = scrubbedAdviceText(a.payload.text);
        if (text !== null) await retentionRepository.rewriteAdvice(tx, a.id, { ...a.payload, text }, now);
      }
    });
    if (rows.length < BATCH) break;
  }

  // Trips, after their bookings (a trip is done with once they are).
  for (;;) {
    const trips = await retentionRepository.tripsWithDriver(cut, companyId, BATCH);
    if (!trips.length) break;
    await inTx(async (tx) => {
      await retentionRepository.allowHistoryScrub(tx);
      // In id order, as every transaction takes several rows of one kind (services/lockOrder.ts; Review 4, B lock
      // minor 3). The read hands them over so; sorted here too, so the order does not hang on that read.
      for (const trip of [...trips].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
        await retentionRepository.clearTrip(tx, trip.id, now);
        of(trip.companyId).trips++;
      }
      for (const ev of await retentionRepository.eventsOf(tx, [], trips.map((x) => x.id))) {
        const next = scrubbedPayload(ev.kind, ev.payload);
        if (next) {
          await retentionRepository.rewriteEvent(tx, ev.id, next);
          of(ev.companyId).events++;
        }
      }
    });
    if (trips.length < BATCH) break;
  }

  for (const [cid, n] of await retentionRepository.clearSessions(monthsBefore(now, PORTAL_IP_KEPT_MONTHS), companyId)) of(cid).sessions += n;

  const runs = new Map<string, RetentionRun>();
  for (const cid of await retentionRepository.companies(companyId)) {
    const run: RetentionRun = { at: now.toISOString(), by, ...(counts.get(cid) ?? zero()) };
    await retentionRepository.recordRun(cid, run);
    runs.set(cid, run);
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
