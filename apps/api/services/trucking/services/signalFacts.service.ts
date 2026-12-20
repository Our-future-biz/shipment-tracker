import log from "encore.dev/log";
import { shipments } from "~encore/clients";
import type { TruckingSettings } from "../interfaces/interfaces";
import { BEFORE_PICKUP, marginAskedAt } from "../lib/consignmentRules";
import type { JobClaimFact } from "../lib/consignmentSignals";
import { vettedProfile } from "../lib/haulierRules";
import { safetyAdviserNamed } from "../lib/settingsRules";
import { freeMinutesFor } from "../lib/avizaceRules";
import { closedStopTexts, countriesAhead } from "../lib/stopDays";
import { countryHolidays } from "../lib/stopHolidays";
import { statutoryHolidays } from "../../../lib/workingDays";
import { addDays, businessDay } from "../../../lib/businessDate";
import { adrStops, runsOf, waitingStops, type ReadFacts } from "../lib/signalFacts";
import { priceEvents } from "../repositories/event.repository";
import { exceptionRepository } from "../repositories/exception.repository";
import { haulierRepository } from "../repositories/haulier.repository";
import { truckingDocumentRepository } from "../repositories/truckingDocument.repository";
import type { TruckingConsignmentRecord, TruckingLegRecord, TruckingTripRecord } from "../schemas/truckingConsignment.schema";
import { toProfile } from "./haulier.service";

// What the signal rule needs beside the consignments' own rows (Council Outlay 16, step 3): what stops
// dangerous goods, the waiting times recorded and the open cargo claims of the jobs. READ ONLY. Each is
// asked only for the consignments it can concern, so a list with none of them reads nothing more.

/** As many consignments as _internalTruckingCargoClaims takes at once. */
const CLAIMS_PER_CALL = 500;

type TripOf = (c: TruckingConsignmentRecord) => TruckingTripRecord | null;

/** Why the order of each dangerous load may not go out, by consignment; nothing is read when none carries any. */
export async function adrStopsOf(companyId: string, rows: TruckingConsignmentRecord[], liveTrip: TripOf, settings: TruckingSettings): Promise<Map<string, string[]>> {
  const adr = rows.filter((c) => c.load.adr && !c.cancelledAt && BEFORE_PICKUP.includes(c.status));
  if (!adr.length) return new Map();
  const [profiles, documents] = await Promise.all([
    haulierRepository.findMany(companyId, [...new Set(adr.flatMap((c) => liveTrip(c)?.haulierCustomerId ?? []))]),
    truckingDocumentRepository.withAdrDocument(companyId, adr.map((c) => c.id)),
  ]);
  const capable = new Set(profiles.filter((p) => vettedProfile(toProfile(p)).adrCapable).map((p) => p.profile.customerId));
  const adviserNamed = safetyAdviserNamed(settings.adrSafetyAdviser);
  return new Map(
    adr.map((c) => {
      const trip = liveTrip(c);
      return [c.id, adrStops(c, trip, { adviserNamed, haulierCapable: !!trip && capable.has(trip.haulierCustomerId), documentOnFile: documents.has(c.id) })];
    }),
  );
}

async function waitingOf(companyId: string, rows: TruckingConsignmentRecord[], settings: TruckingSettings): Promise<Map<string, ReadFacts["waiting"]>> {
  const stood = rows.flatMap((c) => {
    const stops = c.cancelledAt || c.readyToBillAt ? [] : waitingStops(c, settings.waitingFreeTime);
    return stops.length ? [{ id: c.id, stops }] : [];
  });
  if (!stood.length) return new Map();
  const recorded = await exceptionRepository.waitingCounts(companyId, stood.map((s) => s.id));
  return new Map(stood.map((s) => [s.id, { stops: s.stops, recorded: recorded.get(s.id) ?? 0 }]));
}

/**
 * The open cargo claims of the consignments' road jobs, as Shipments judges them, counted from the
 * consignment's own delivery; null when they cannot be read. A claim a damage or shortage of ours opened
 * is said on the consignments it is for; one written on the job by hand, on each of the job's consignments asked.
 */
async function jobClaimsOf(companyId: string, rows: TruckingConsignmentRecord[], holidays: readonly string[]): Promise<Map<string, JobClaimFact[]> | null> {
  const carried = rows.filter((c) => (c.pickedUpAt || c.gateInAt) && !c.cancelledAt && !c.readyToBillAt);
  if (!carried.length) return new Map();
  try {
    const claims = [];
    for (let i = 0; i < carried.length; i += CLAIMS_PER_CALL) {
      const asked = carried.slice(i, i + CLAIMS_PER_CALL).map((c) => ({ id: c.id, shipmentId: c.shipmentId, deliveredAt: c.deliveredAt?.toISOString() ?? null }));
      claims.push(...(await shipments._internalTruckingCargoClaims({ consignments: asked, holidays: [...holidays] })).claims);
    }
    const ours = await exceptionRepository.consignmentsOfClaims(companyId, [...new Set(claims.map((x) => x.claimId))]);
    const out = new Map<string, JobClaimFact[]>();
    for (const { consignmentId, claimId, text, urgent } of claims) {
      const on = ours.get(claimId);
      if (on && !on.has(consignmentId)) continue;
      const list = out.get(consignmentId) ?? [];
      if (!list.some((x) => x.text === text)) list.push({ text, urgent });
      out.set(consignmentId, list);
    }
    return out;
  } catch (err) {
    log.warn(err, "trucking: the cargo claims of the jobs were not read");
    return null;
  }
}

/** Since when each margin below the floor waits for a manager, before its pick-up (K8); nothing is read when none waits. */
async function marginsAsked(companyId: string, waiting: TruckingConsignmentRecord[], liveTrip: TripOf): Promise<Map<string, Date>> {
  if (!waiting.length) return new Map();
  const events = await priceEvents(companyId, waiting.map((c) => c.id));
  return new Map(waiting.map((c) => [c.id, marginAskedAt(c, liveTrip(c), events.filter((e) => e.consignmentId === c.id))]));
}

/** How far ahead a day off at a stop abroad is looked for. */
const CLOSED_STOP_DAYS = 120;

/**
 * The stops planned on a day off of their country, by consignment; nothing is read when none is abroad. `known` is false
 * when a country's uploaded days off could not be read: only its days by law are judged then (Slovakia's; none for any
 * other country), so a stop on its holiday may go unsaid - named where the parts not read are, never taken as no day off.
 */
async function closedStopsOf(companyId: string, rows: TruckingConsignmentRecord[]): Promise<{ closed: Map<string, string[]>; known: boolean }> {
  const today = businessDay(new Date());
  const to = addDays(today, CLOSED_STOP_DAYS);
  let known = true;
  const daysOff = new Map(
    await Promise.all(
      countriesAhead(rows, today).map(async (country) => {
        const days = await countryHolidays(companyId, country, today, to).catch((err) => {
          log.warn(err, "trucking: the uploaded holidays of a stop's country were not read", { country });
          known = false;
          return statutoryHolidays(country, today, to);
        });
        return [country, days] as const;
      }),
    ),
  );
  if (!daysOff.size) return { closed: new Map(), known };
  const closed = new Map(rows.flatMap((c) => {
    const texts = closedStopTexts(c, today, daysOff);
    return texts.length ? [[c.id, texts] as const] : [];
  }));
  return { closed, known };
}

/** The facts of each consignment, whether its job's claims are among them, and whether the days off at its stops abroad were read. */
export async function signalFactsOf(
  companyId: string,
  rows: TruckingConsignmentRecord[],
  tripFor: TripOf,
  ltl: { legs: TruckingLegRecord[]; tripOf: ReadonlyMap<string, TruckingTripRecord> },
  settings: TruckingSettings,
  holidays: readonly string[],
  /** Whether its margin is below the floor with no answer that stands */
  marginWaits: (c: TruckingConsignmentRecord) => boolean,
): Promise<{ of: (id: string) => ReadFacts; claimsKnown: boolean; stopDaysKnown: boolean }> {
  const liveTrip: TripOf = (c) => {
    const trip = tripFor(c);
    return trip && !trip.cancelledAt ? trip : null;
  };
  const onTheWay = rows.filter((c) => (c.pickedUpAt || c.gateInAt) && !c.deliveredAt && !c.cancelledAt).map((c) => c.id);
  const unanswered = rows.filter((c) => BEFORE_PICKUP.includes(c.status) && !c.cancelledAt && marginWaits(c));
  const [adr, waiting, claims, redelivered, asked, closed] = await Promise.all([adrStopsOf(companyId, rows, liveTrip, settings), waitingOf(companyId, rows, settings), jobClaimsOf(companyId, rows, holidays), exceptionRepository.redeliveredAt(companyId, onTheWay), marginsAsked(companyId, unanswered, liveTrip), closedStopsOf(companyId, rows)]);
  const byId = new Map(rows.map((c) => [c.id, { runs: runsOf(c, ltl.legs, ltl.tripOf), freeMinutes: freeMinutesFor(c.scope, settings.waitingFreeTime) }]));
  return {
    of: (id) => ({ ...byId.get(id), redeliveryAt: redelivered.get(id), closedStops: closed.closed.get(id), marginAskedAt: asked.get(id), adrStops: adr.get(id), waiting: waiting.get(id), jobClaims: claims?.get(id) }),
    claimsKnown: claims !== null,
    stopDaysKnown: closed.known,
  };
}
