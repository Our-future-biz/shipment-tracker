import { api, APIError, ErrCode } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { collectionTariffService, type CollectionOffersQuery } from "../services/collectionTariff.service";
import { oceanTariffService, type OceanOffersQuery } from "../services/oceanTariff.service";
import { railTariffService, type RailOffersQuery } from "../services/railTariff.service";
import { tariffRepository } from "../repositories/tariff.repository";
import { collectionOfferSummary, oceanOfferSummary, railOfferSummary, type QuoteOfferSummary } from "../lib/quoteOfferSummary";
import type { CollectionFreightMode, RailDirection, TariffPortCode } from "../interfaces/interfaces";
import { isUuid } from "../../../lib/uuid";

// What the overnight tariff check of quotes (services/quotes) asks of the tariffs. Internal only, and
// for the company the check calls as (its auth data, as every service call the offers make needs it).

interface TariffRefsRequest {
  /** YYYY-MM-DD the tariffs must still be valid on */
  date: string;
  /** The tariffRef of buying lines: "ocean:<versionId>:<rateId>", "rail:<versionId>:<rateId>", "collection:<versionId>" */
  refs: string[];
}

interface TariffRefCheck {
  ref: string;
  /** Its price holds on the day, or starts to later (startsLater): its last day has not passed */
  valid: boolean;
  /** The price starts after the day, as on a quote priced for a date to come */
  startsLater: boolean;
  /** The first day the line's price holds: the version's, or a rail rate's own when it starts later; null when the version is gone */
  validFrom: string | null;
  /** The tariff the version belongs to; null when the version is gone */
  tariffId: string | null;
  /**
   * The last day the line's price holds: the version's, or a rail rate's own when it ends first;
   * null when open. A valid tariff's end date can be moved after the line was priced, and the
   * quote's lines keep the date the check reads here (quotes lib/tariffOvernight, tariffValidTo).
   */
  validTo: string | null;
  /**
   * What the tariff is for now: a rail tariff's ports, import / export, a collections tariff's freight. A line
   * priced before one of them was taken off the tariff is told by it. Empty when the version is gone.
   */
  ports: TariffPortCode[];
  directions: RailDirection[];
  freightModes: CollectionFreightMode[];
}

/** Whether each tariffRef is still valid on the day (its version, and a rail rate's own dates), and its last valid day. */
export const _quoteTariffRefs = api(
  { expose: false, auth: true, method: "POST", path: "/internal/tariffs/quote-refs" },
  async ({ date, refs }: TariffRefsRequest): Promise<{ checks: TariffRefCheck[] }> => {
    const companyId = getAuthData()!.companyID;
    const parts = refs.map((ref) => {
      const [kind, versionId, rateId] = ref.split(":");
      return { ref, kind, versionId: versionId ?? "", rateId: rateId ?? "" };
    });
    const versionIds = [...new Set(parts.map((p) => p.versionId).filter(isUuid))];
    const railRateIds = [...new Set(parts.filter((p) => p.kind === "rail").map((p) => p.rateId).filter(isUuid))];
    const { versions, validRailRates } = await tariffRepository.quoteRefs(companyId, date, versionIds, railRateIds);
    const byId = new Map(versions.map((v) => [v.id, v]));
    const validRates = new Map(validRailRates.map((r) => [r.id, r]));
    return {
      checks: parts.map(({ ref, kind, versionId, rateId }) => {
        const version = byId.get(versionId);
        const rate = kind === "rail" && rateId ? validRates.get(rateId) : undefined;
        // As a rail offer gives it (railTariff.service offers): the earlier of the rate's and the version's.
        const validTo = [version?.validTo, rate?.validTo].filter((d): d is string => !!d).sort()[0] ?? null;
        const validFrom = [version?.validFrom, rate?.validFrom].filter((d): d is string => !!d).sort().at(-1) ?? null;
        return {
          ref,
          tariffId: version?.tariffId ?? null,
          validTo,
          valid: !!version?.valid && (kind !== "rail" || !rateId || !!rate),
          startsLater: !!version?.startsLater || !!rate?.startsLater,
          validFrom,
          ports: version?.ports ?? [],
          directions: version?.directions ?? [],
          freightModes: version?.freightModes ?? [],
        };
      }),
    };
  },
);

interface QuoteOffersRequest {
  ocean?: OceanOffersQuery;
  rail?: RailOffersQuery;
  collection?: CollectionOffersQuery;
}

interface QuoteOffersResponse {
  offers: QuoteOfferSummary[];
  /**
   * With no refusals, why the tariffs refused to price the whole route (a port without rail tariffs, a
   * consignment out of range). With refusals, the first of their reasons when nothing is offered, so it
   * names one tariff, not the route. Null when nothing was refused, or when something is offered.
   */
  refused: string | null;
  /** The tariffs that serve the route but gave no offer, each with why; another tariff's offer does not make a reason go away */
  refusals: TariffRefusal[];
}

/** A tariff that serves a route but gave no offer for it, and why. */
interface TariffRefusal {
  tariffId: string;
  reason: string;
}

/** What a kind of tariff answers for a route; the reasons are left out by a kind that tells none. */
interface RouteAnswer<T> {
  offers: T[];
  refused?: string | null;
  refusals?: TariffRefusal[];
}

// A route the tariffs refuse has no offers, and says why: the check then keeps the quote's lines.
async function offersOr<T>(ask: () => Promise<RouteAnswer<T>>, summary: (offer: T) => QuoteOfferSummary): Promise<QuoteOffersResponse> {
  try {
    const { offers, refused = null, refusals = [] } = await ask();
    return { offers: offers.map(summary), refused, refusals };
  } catch (err) {
    if (err instanceof APIError && err.code === ErrCode.InvalidArgument) return { offers: [], refused: err.message, refusals: [] };
    throw err;
  }
}

/** What the tariffs offer for one route today, in short. Exactly one of ocean, rail or collection is asked. */
export const _quoteTariffOffers = api(
  { expose: false, auth: true, method: "POST", path: "/internal/tariffs/quote-offers" },
  async ({ ocean, rail, collection }: QuoteOffersRequest): Promise<QuoteOffersResponse> => {
    const companyId = getAuthData()!.companyID;
    if (ocean) return offersOr(() => oceanTariffService.offers(companyId, ocean), oceanOfferSummary);
    if (rail) return offersOr(() => railTariffService.offers(companyId, rail), railOfferSummary);
    if (collection) return offersOr(() => collectionTariffService.offers(companyId, collection), collectionOfferSummary);
    return { offers: [], refused: "no route was given", refusals: [] };
  },
);
