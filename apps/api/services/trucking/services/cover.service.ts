import log from "encore.dev/log";
import { businessDay } from "../../../lib/businessDate";
import type { TripCover } from "../interfaces/interfaces";
import { tripCover } from "../lib/cover";
import { NOTHING_VETTED, vettedProfile } from "../lib/haulierRules";
import { haulierRepository, type StoredProfile } from "../repositories/haulier.repository";
import type { TruckingConsignmentRecord, TruckingTripRecord } from "../schemas/truckingConsignment.schema";
import { toProfile } from "./haulier.service";
import { eurRate } from "./rate.service";

/** What a cover is judged by, read once for several trips (tripService.coverWaiting): the hauliers' profiles and today's ČNB rate. */
export interface CoverSources {
  /** By the haulier's customer id */
  hauliers: ReadonlyMap<string, StoredProfile>;
  /** Today's EUR rate, asked only when something is in EUR; null when there is none */
  rate: () => Promise<number | null>;
}

/** Today's ČNB rate of EUR, or null (and a warning) when the fx service has none to give. */
async function todaysRate(): Promise<number | null> {
  try {
    return (await eurRate(businessDay(new Date())))?.rate ?? null;
  } catch (err) {
    log.warn(err, "trucking: no ČNB rate for the cargo cover");
    return null;
  }
}

/** The sources of the covers of these hauliers' trips: one read of the profiles, and the rate read at most once. */
export async function coverSources(companyId: string, haulierCustomerIds: string[]): Promise<CoverSources> {
  const stored = await haulierRepository.findMany(companyId, [...new Set(haulierCustomerIds)]);
  let rate: Promise<number | null> | undefined;
  return { hauliers: new Map(stored.map((x) => [x.profile.customerId, x])), rate: () => (rate ??= todaysRate()) };
}

/**
 * A truck's goods against its haulier's approved cargo cover (Owl Council 3, C4 · M5 · H9, D25): the
 * goods value of the live loads on it, in CZK at today's ČNB rate, against the insurance limit a
 * manager approved (H5) - or a lower one typed since, which counts at once (Test Council S7-06).
 * `from`: the profile and the rate already read for several trips (coverSources); read here without it.
 */
export async function tripCoverOf(companyId: string, trip: TruckingTripRecord, consignments: readonly TruckingConsignmentRecord[], from?: CoverSources): Promise<TripCover> {
  const stored = from ? from.hauliers.get(trip.haulierCustomerId) : (await haulierRepository.findMany(companyId, [trip.haulierCustomerId]))[0];
  const profile = stored ? toProfile(stored) : null;
  const goods = consignments.filter((c) => !c.cancelledAt).map((c) => ({ amount: c.load.goodsValue ?? null, currency: c.load.goodsValueCurrency ?? ("CZK" as const) }));
  // The rate is read when the goods, the approved cover or the cover typed since is in EUR: the lower
  // of the two covers is the one compared, in CZK when their currencies differ.
  const coverInEur = !!profile?.vetted && [profile.vetted, profile].some((x) => x.insuranceLimit !== null && x.insuranceLimit !== undefined && x.insuranceCurrency === "EUR");
  const needsRate = goods.some((g) => g.amount !== null && g.currency === "EUR") || coverInEur;
  const rate = needsRate ? await (from ? from.rate() : todaysRate()) : null;
  const vetted = profile ? vettedProfile(profile, rate) : { ...NOTHING_VETTED };
  const ends = vetted.insuranceValidTo && vetted.insuranceValidTo < trip.plannedPickupDate ? vetted.insuranceValidTo : null;
  return tripCover(goods, { amount: vetted.insuranceLimit, currency: vetted.insuranceCurrency === "EUR" ? "EUR" : "CZK" }, rate, trip.coverRelease ?? null, ends);
}
