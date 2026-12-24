import { randomUUID } from "node:crypto";
import { appMeta } from "encore.dev";
import { APIError, ErrCode } from "encore.dev/api";
import log from "encore.dev/log";
import { tariffs, trucking } from "~encore/clients";
import { businessDay, businessMinutes } from "../../../lib/businessDate";
import { quoteThreadOf } from "../../../lib/salesReference";
import { quoteCommentRepository } from "../repositories/quoteComment.repository";
import { salesQuoteRepository } from "../repositories/salesQuote.repository";
import type { SalesQuoteRecord } from "../schemas/quote.schema";
import type { ServiceLevelCode } from "../../trucking/interfaces/interfaces";
import type { QuoteRoadInput } from "../interfaces/interfaces";
import { choosePricing, rateRequestOf, roadPricingOf as pricingRecordOf, truckingLines } from "../lib/roadPricing";
import {
  actionForLapsed,
  applyTariffActions,
  isTariffCheckable,
  notServedReason,
  picksOf,
  pricedForStart,
  requestOfPick,
  roadActionFor,
  roadPricingOf,
  roadRatingDay,
  TARIFF_CHECK_AUTHOR_ID,
  TARIFF_CHECK_AUTHOR_NAME,
  TARIFF_CHECK_STATUSES,
  tariffRefsOf,
  withPickIds,
  type OffersAsked,
  type RoadRated,
  type TariffAction,
} from "../lib/tariffOvernight";
import { carryKeys } from "../utils/quoteDocument.utils";
import { applyTransition, pricingEntry, stateOf, type LifecycleContext } from "../utils/quoteLifecycle.utils";

// Checks the tariffs behind every quote not yet sent, and every revision of a Won quote (its prices
// are open), once a night (lib/tariffOvernight says what becomes of each). What changes is told in the quote's Sales chat, tagging its owner, which also
// puts it under the owner's bell. A quote someone saved meanwhile is left for the next night, as
// is one whose tariffs could not be read.

/** How many quotes are found at a time; each is read again whole only when its turn comes. */
export const TARIFF_CHECK_PAGE = 200;

/**
 * What the check's save takes from the quote as stored at that moment: every key only the server
 * writes (its status, history, owner, validity, rates), so a move made meanwhile that wrote no new
 * version of the document is kept - except the road pricing and its margin approval, which the
 * check itself moves or clears.
 */
export const TARIFF_CHECK_CARRY: readonly string[] = carryKeys().filter((key) => key !== "roadPricing" && key !== "marginApproval");

// Who the check calls the other services as: nobody in particular, of the quote's company. Every
// call it makes needs it - the tariffs and trucking answer for that company alone, and the offers
// ask the Customer Database for their suppliers.
const authOf = (quote: SalesQuoteRecord) => ({ userID: TARIFF_CHECK_AUTHOR_ID, companyID: quote.companyId, role: "user" });
type CheckAuth = ReturnType<typeof authOf>;

// A road quote is rated again as the Sales editor would, for its service level and haulier, and the
// trucking tariffs are asked whether the versions it was priced on still hold on its rating day: only
// a lapsed version holds it for approval (lib/tariffOvernight roadActionFor).
async function roadAction(quote: SalesQuoteRecord, data: Record<string, unknown>, today: string, authData: CheckAuth): Promise<TariffAction | null> {
  const pricing = roadPricingOf(data);
  if (!pricing) return null;
  const road = data.road as unknown as QuoteRoadInput;
  const level = pricing.serviceLevel as ServiceLevelCode;
  const day = roadRatingDay(road.pickupDate, today);
  const rate = async (): Promise<RoadRated | null> => {
    try {
      // Trucking's internal rating: the check calls as role "user", which its public one refuses (Owl Council 3, T1).
      const rated = await trucking._internalTruckingRate(rateRequestOf({ ...road, pickupDate: day }, level, quote.customerId, today), { authData });
      const result = rated.results.find((r) => r.serviceLevel === level);
      const choice = result ? choosePricing(result, pricing.buy?.haulierCustomerId ?? null) : null;
      if (!result || !choice?.ok) return null;
      // As a pricing in the editor records it (salesQuote.service roadPrice).
      const recorded = pricingRecordOf(result, choice.sell, choice.buy, rated.ratedAt);
      const buyLines = choice.buy ? truckingLines(choice.buy, result.serviceLevel, { name: choice.buy.ownerName ?? "", customerId: choice.buy.ownerCustomerId ?? "" }) : [];
      return { sell: recorded.sell, buy: recorded.buy, buyLines };
    } catch (err) {
      if (err instanceof APIError && err.code === ErrCode.InvalidArgument) return null;
      throw err;
    }
  };
  const ids = [pricing.sell.tariffVersionId, ...(pricing.buy ? [pricing.buy.tariffVersionId] : [])];
  const [rated, { valid }] = await Promise.all([rate(), trucking._internalTruckingVersionsValid({ ids, date: day }, { authData })]);
  return roadActionFor(pricing, rated, ids.every((id) => valid.includes(id)));
}

// Writes what the check changed, with its lines of the history - and, when transport was left without a
// valid price, a quote Ready to Send back to Draft: nobody sends it without looking. Only while the quote
// is the version read and its prices are still open.
async function saveChanges(quote: SalesQuoteRecord, next: Record<string, unknown>, { history, leftWithout, today, at }: { history: string[]; leftWithout: boolean; today: string; at: Date }): Promise<{ backToDraft: boolean } | null> {
  const ctx: LifecycleContext = { at, today, userId: TARIFF_CHECK_AUTHOR_ID, userEmail: TARIFF_CHECK_AUTHOR_NAME };
  return salesQuoteRepository.withLockedQuote(quote.companyId, quote.quoteNumber, async (locked, tx) => {
    if (locked.dataVersion !== quote.dataVersion || !isTariffCheckable(locked.status, locked.data)) return null;
    const before = quote.data as Record<string, unknown>;
    const state = stateOf(locked);
    const back = leftWithout && state.status === "ready_to_send" ? applyTransition(state, { to: "draft", comment: "Transport was left without a valid tariff price" }, ctx) : null;
    const moved = back?.changed ? back : null;
    await salesQuoteRepository.writeLifecycle(tx, locked, {
      state: moved?.state ?? state,
      entries: [...history.map((line) => pricingEntry("tariff", line, ctx)), ...(moved ? [moved.entry] : [])],
      document: Object.fromEntries(Object.entries(next).filter(([key, value]) => value !== before[key])),
      drop: Object.keys(before).filter((key) => !(key in next)),
    });
    return { backToDraft: !!moved };
  });
}

/** Checks one quote, read again now; whether it was changed. */
export async function checkQuote(found: { companyId: string; quoteNumber: string }, today: string, at = new Date()): Promise<boolean> {
  // As it is now, not as it was when the run found it: it may have been sent, decided or edited since.
  // Not sent yet, or the revision of a Won quote: a Won quote that is no revision is never touched.
  const quote = await salesQuoteRepository.loadSales(found.companyId, found.quoteNumber);
  if (!quote || !isTariffCheckable(quote.status, quote.data)) return false;
  const data = withPickIds(quote.data as Record<string, unknown>, randomUUID);
  const authData = authOf(quote);
  const refs = tariffRefsOf(data);
  const { checks } = refs.length ? await tariffs._quoteTariffRefs({ date: today, refs }, { authData }) : { checks: [] };

  // Picks that ask the same are asked once.
  const answers = new Map<string, Promise<OffersAsked>>();
  const offersFor = (request: Record<string, unknown>) => {
    const key = JSON.stringify(request);
    const answer = answers.get(key) ?? tariffs._quoteTariffOffers({ ...request }, { authData });
    answers.set(key, answer);
    return answer;
  };

  const actions: TariffAction[] = [];
  for (const { ref, valid, tariffId, startsLater, validFrom, validTo, ports, directions, freightModes } of checks) {
    for (const pick of picksOf(data, ref)) {
      // A tariff that only starts later holds lines priced for that time; its start may also have been
      // moved after they were priced, which leaves them without a price for today.
      const pricedFor = valid && startsLater && validFrom ? pricedForStart(data, pick, validFrom) : null;
      if (valid && (pricedFor === null || pricedFor === "later")) {
        const reason = notServedReason(data, pick, { ports, directions, freightModes });
        actions.push(reason ? { ...pick, do: "unchecked", reason, stillValid: true } : { ...pick, do: "keep", validTo });
        continue;
      }
      const ask = requestOfPick(data, pick, today);
      const action = "request" in ask ? actionForLapsed(pick, data, tariffId, await offersFor(ask.request)) : actionForLapsed(pick, data, tariffId, null, ask.reason);
      // Lines that do not say which day they were priced for may be for the later one: without a rate for today they stay.
      actions.push(pricedFor === "unknown" && action.do !== "swap" && action.do !== "update" ? { ...pick, do: "keep", validTo } : action);
    }
  }
  const road = await roadAction(quote, data, today, authData);
  if (road) actions.push(road);
  if (!actions.length) return false;

  const { data: next, messages, changed, stampsOnly, history, leftWithout } = applyTariffActions(data, actions);
  if (!changed) return false;
  // Written only while the quote is the version read above and its prices are still open. A night
  // that only notes a still-valid tariff's last valid day on its lines - every quote priced before
  // the day was kept, the first night after the deploy - makes no new version (mock council S2-6):
  // a colleague's page left open with unsaved edits is not refused as "changed meanwhile" for it.
  // Their save puts the day the tariffs have then on its lines, or keeps the noted one when they can't
  // be read (lib/tariffOvernight keepNotedValidTo, system-21 mock council review of M4).
  const saved = stampsOnly
    ? await salesQuoteRepository.saveDocument(
        quote.companyId,
        quote.quoteNumber,
        { data: next, carry: [...TARIFF_CHECK_CARRY] },
        { dataVersion: quote.dataVersion },
        { statuses: TARIFF_CHECK_STATUSES, wonRevision: true, keepVersion: true },
      )
    : await saveChanges(quote, next, { history, leftWithout, today, at });
  if (!saved) return false;
  if ("backToDraft" in saved && saved.backToDraft) messages.push("The quote went from Ready to Send back to Draft.");
  if (messages.length) {
    await quoteCommentRepository.createForCompany(quote.companyId, {
      threadRef: quoteThreadOf(quote.quoteNumber),
      quoteNumber: quote.quoteNumber,
      authorId: TARIFF_CHECK_AUTHOR_ID,
      message: messages.join("\n"),
      mentionedUserIds: quote.ownerUserId ? [quote.ownerUserId] : [],
    });
  }
  return true;
}

export async function runTariffCheck(now = new Date()): Promise<void> {
  const today = businessDay(now);
  let afterId: string | null = null;
  let found = 0;
  let changed = 0;
  for (;;) {
    const page: { id: string; companyId: string; quoteNumber: string }[] = await salesQuoteRepository.unsentWithTariffLines(afterId, TARIFF_CHECK_PAGE);
    for (const quote of page) {
      found++;
      try {
        if (await checkQuote(quote, today)) changed++;
      } catch (err) {
        log.error(err, "tariff check of a quote failed", { quoteNumber: quote.quoteNumber });
      }
    }
    if (page.length < TARIFF_CHECK_PAGE) break;
    afterId = page[page.length - 1]!.id;
  }
  log.info("overnight tariff check done", { quotes: found, changed });
}

// Cron jobs don't fire under `encore run`. Locally a minute timer runs the check at the same hour,
// only while the app is on then: it never catches up at start-up, so restarting the app changes no quote.
const LOCAL_FROM = 3 * 60;
const LOCAL_UNTIL = LOCAL_FROM + 5;
let started = false;
let doneFor = "";

export function startLocalTariffCheck(): void {
  if (started) return;
  started = true;
  if (appMeta().environment.cloud !== "local") return;
  setInterval(() => {
    const now = new Date();
    const minutes = businessMinutes(now);
    const today = businessDay(now);
    if (minutes < LOCAL_FROM || minutes >= LOCAL_UNTIL || doneFor === today) return;
    doneFor = today;
    void runTariffCheck(now).catch((err) => log.error(err, "overnight tariff check failed"));
  }, 60_000).unref();
}
