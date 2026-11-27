import log from "encore.dev/log";
import { businessDay } from "../../../lib/businessDate";
import type { TripCover } from "../interfaces/interfaces";
import { tripCover } from "../lib/cover";
import { NOTHING_VETTED, vettedProfile } from "../lib/haulierRules";
import { haulierRepository } from "../repositories/haulier.repository";
import type { TruckingConsignmentRecord, TruckingTripRecord } from "../schemas/truckingConsignment.schema";
import { toProfile } from "./haulier.service";
import { eurRate } from "./rate.service";

/**
 * A truck's goods against its haulier's approved cargo cover (Owl Council 3, C4 · M5 · H9, D25): the
 * goods value of the live loads on it, in CZK at today's ČNB rate, against the insurance limit a
 * manager approved (only approved values count, H5).
 */
export async function tripCoverOf(companyId: string, trip: TruckingTripRecord, consignments: readonly TruckingConsignmentRecord[]): Promise<TripCover> {
  const [stored] = await haulierRepository.findMany(companyId, [trip.haulierCustomerId]);
  const vetted = stored ? vettedProfile(toProfile(stored)) : { ...NOTHING_VETTED };
  const goods = consignments.filter((c) => !c.cancelledAt).map((c) => ({ amount: c.load.goodsValue ?? null, currency: c.load.goodsValueCurrency ?? ("CZK" as const) }));
  const needsRate = goods.some((g) => g.amount !== null && g.currency === "EUR") || (vetted.insuranceLimit !== null && vetted.insuranceCurrency === "EUR");
  let rate: number | null = null;
  if (needsRate) {
    try {
      rate = (await eurRate(businessDay(new Date())))?.rate ?? null;
    } catch (err) {
      log.warn(err, "trucking: no ČNB rate for the cargo cover");
    }
  }
  return tripCover(goods, { amount: vetted.insuranceLimit, currency: vetted.insuranceCurrency === "EUR" ? "EUR" : "CZK" }, rate, trip.coverRelease ?? null);
}
