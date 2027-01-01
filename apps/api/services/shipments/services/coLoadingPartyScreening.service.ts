import { APIError } from "encore.dev/api";
import { businessDay } from "../../../lib/businessDate";
import { userEmailOf } from "../../../lib/companyUsers";
import { canManageSales } from "../../../lib/salesPolicy";
import { screeningRefusal, type ScreeningInput, type ScreeningResult } from "../../../lib/screening";
import { isUuid } from "../../../lib/uuid";
import { CANCELLED_STATUS } from "../lib/fieldDefaults";
import { mostPressingScreening, nameKeyOf, shipmentsScreening, typedNameRefusal, typedNameScreening, type LastScreening, type ShipmentsScreening, type TypedScreening } from "../lib/coLoadingScreening";
import { coLoadingPartyScreeningRepository as repo } from "../repositories/coLoadingPartyScreening.repository";
import { coLoadingMatchNoticeService } from "./coLoadingMatchNotice.service";
import { lastScreeningsOf, matchedByNameOf } from "./coLoadingScreeningRead";

/** How many shipments' screening is asked for at once: Link shipments offers 100. */
export const SHIPMENTS_SCREENING_MAX = 200;

/** Today in Prague, YYYY-MM-DD: the day a clear screening's year is judged against. */
const today = () => businessDay(new Date());

/** What a clear is refused with while the Customer Database cannot say whether a company of the name matched there. */
export const CLEAR_NOT_JUDGED =
  "The Customer Database could not be read, so a company of this name that matched there would not be seen: record the clear screening again in a moment.";

// The sanctions screening of a Co-Loading shipment's parties where people decide (Test Council S2-Q2),
// and the screening the desk records for a party typed by hand (S2-Q3). The app checks no list: it
// keeps the word of whoever checked (lib/screening). A typed name's hit follows the name, on whichever
// shipment it was recorded (Review money M2); a clear after a hit counts only on the shipments it was
// recorded with (Review 2, R2-M1).
class CoLoadingPartyScreeningService {
  /**
   * The parties of these shipments of the company and how each stands (Test Council S2-Q2): beside a
   * shipment Link shipments offers, before it goes in a box, and on the shipment's own page. For
   * everyone: no money. An id that is no shipment of the company is left out; a cancelled shipment has
   * no parties to judge. `read` is false when the Customer Database did not answer. A name typed by
   * hand stands as lib/coLoadingScreening typedNameScreening says: a hit of the name anywhere - or of a
   * Customer Database company of the same name - unless a manager cleared this shipment's party after it.
   */
  async ofShipments(shipmentIds: readonly string[], companyId: string): Promise<ShipmentsScreening> {
    const ids = [...new Set(shipmentIds.filter(isUuid).map((id) => id.toLowerCase()))];
    if (ids.length > SHIPMENTS_SCREENING_MAX) throw APIError.invalidArgument(`At most ${SHIPMENTS_SCREENING_MAX} shipments at once.`);
    if (ids.length === 0) return { read: true, shipments: [] };
    const parties = await repo.partiesOfShipments(ids, companyId);
    const known = await lastScreeningsOf(parties, companyId);
    return shipmentsScreening(parties, known?.byId ?? null, today(), CANCELLED_STATUS, known?.matchedByName, known?.validDays);
  }

  /**
   * Records a screening of a party typed by hand on the sailing's shipments (Test Council S2-Q3, the
   * owner's answer (b)): on every shipment of the sailing that carries the name, kept with
   * each. Everyone may, as in the Customer Database, and the same rules hold (lib/screening): the lists
   * checked, who or what matched, and setting a name back to clear after a match is a manager's, with
   * the reason - judged under the sailing's lock on what each shipment of the sailing that carries the
   * name shows (typedNameScreening): a match recorded on last week's sailing, or a Customer Database
   * company of the same name that matched, is not cleared by a plain user on this one (Review money
   * M2). A manager's clear is these shipments' only: every other shipment that types the name keeps
   * the hit until a manager clears it there too (Review 2, R2-M1).
   */
  async recordTyped(sailingId: string, companyId: string, actor: { userID: string; role: string }, input: ScreeningInput & { name: string }): Promise<void> {
    // A malformed id is no sailing (Review money minor 13): said so, never a database error.
    if (!isUuid(sailingId)) throw APIError.notFound("Sailing not found");
    const nameRefused = typedNameRefusal(input.name ?? "");
    if (nameRefused) throw APIError.invalidArgument(nameRefused);
    const isManager = canManageSales(actor.role);
    // The input first, as far as it goes without what is on record.
    const early = screeningRefusal(input, "", isManager);
    if (early && "refused" in early) throw APIError.invalidArgument(early.refused);
    const name = input.name.trim();
    const nameKey = nameKeyOf(name);
    // A clear is judged on the Customer Database's companies of the name too; asked before the sailing is
    // locked, as no other service is asked while a lock is held. A match or a possible match is anyone's.
    const companies: Map<string, LastScreening[]> | null = input.result === "clear" ? await matchedByNameOf([nameKey], companyId) : new Map();
    if (!companies) throw APIError.unavailable(CLEAR_NOT_JUDGED);
    const outcome = await repo.recordTyped(
      sailingId,
      companyId,
      {
        partyName: name,
        result: input.result as ScreeningResult,
        lists: (input.lists ?? "").trim(),
        note: (input.note ?? "").trim(),
        screenedBy: await userEmailOf(actor.userID),
        screenedByUserId: actor.userID || null,
      },
      CANCELLED_STATUS,
      (onShipments: readonly (readonly TypedScreening[])[]) => {
        // The most pressing of what the sailing's shipments that carry the name show: a hit on any of them is on record here.
        const counts = mostPressingScreening(onShipments.map((entries) => typedNameScreening(nameKey, entries, companies.get(nameKey) ?? [])).filter((t): t is TypedScreening => t !== null));
        const refusal = screeningRefusal(input, counts?.result ?? "", isManager);
        if (refusal && "denied" in refusal) {
          // Matched as a company of the Customer Database, not on any sailing's card: say which.
          throw APIError.permissionDenied(
            counts?.company
              ? `${counts.company.name} in the Customer Database ${counts.company.formerly ? "had this name before" : "reads as this name"} and its screening found ${counts.result === "match" ? "a match" : "a possible match"}: only a manager records this party as clear.`
              : refusal.denied,
          );
        }
        if (refusal) throw APIError.invalidArgument(refusal.refused);
      },
    );
    if (outcome === "gone") throw APIError.notFound("Sailing not found");
    if (outcome === "none") {
      throw APIError.failedPrecondition(`No shipment on this sailing has "${name}" typed by hand any more: its party was changed or picked from the Customer Database meanwhile. Reload the sailing.`);
    }
    // A match is told at once, on every sailing not finished that carries the name (Council Outlay 19, C6).
    if (input.result !== "clear") await coLoadingMatchNoticeService.nameScreened(name, companyId, actor.userID);
  }
}

export const coLoadingPartyScreeningService = new CoLoadingPartyScreeningService();
