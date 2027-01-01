import { APIError } from "encore.dev/api";
import { userEmailOf } from "../../../lib/companyUsers";
import { isUuid } from "../../../lib/uuid";
import { canManageSales } from "../../../lib/salesPolicy";
import { isScreeningHit, screeningNameKey, screeningRefusal, type ScreeningInput, type ScreeningResult } from "../../../lib/screening";
import type { CustomerItem, PartyScreening, ScreeningEntry, ScreeningsCleared } from "../interfaces/interfaces";
import { toCustomerItem, toScreeningEntry } from "../lib/mappers";
import { customerScreeningRepository as repo } from "../repositories/customerScreening.repository";
import { customerService } from "./customer.service";
import { deliverCustomerEvents } from "./customerEvents.service";

/** How many companies another service asks about at once. */
export const SCREENING_AT_ONCE_MAX = 2000;

const toPartyScreening = (r: { id: string; companyName: string; screeningResult: string; screenedAt: Date | null }): PartyScreening => ({
  id: r.id,
  companyName: r.companyName,
  result: r.screeningResult,
  screenedAt: r.screenedAt ? r.screenedAt.toISOString() : null,
});

// A company's sanctions screening (Owl Council 2, C9). The app checks no list: whoever checked records
// what they found, against which lists, and it is kept with who and when (lib/screening for the
// rules). Every company of the Customer Database can be screened; a Co-Loading sailing that carries
// one not screened, or one that matched, is flagged (Shipments).
class ScreeningService {
  async record(companyId: string, customerId: string, actor: { userID: string; role: string }, input: ScreeningInput): Promise<CustomerItem> {
    const isManager = canManageSales(actor.role);
    // The input first, its lengths too, as far as it goes without the stored screening.
    const early = screeningRefusal(input, "", isManager);
    if (early && "refused" in early) throw APIError.invalidArgument(early.refused);
    await customerService.requireLive(customerId, companyId);
    const row = await repo.record(
      companyId,
      customerId,
      {
        result: input.result as ScreeningResult,
        lists: (input.lists ?? "").trim(),
        note: (input.note ?? "").trim(),
        screenedBy: await userEmailOf(actor.userID),
        screenedByUserId: actor.userID || null,
      },
      // Judged again on what is stored, under the row's lock: clearing a party that matched is a manager's.
      (current) => {
        const refusal = screeningRefusal(input, current, isManager);
        if (refusal && "denied" in refusal) throw APIError.permissionDenied(refusal.denied);
        if (refusal) throw APIError.invalidArgument(refusal.refused);
      },
    );
    if (!row) throw APIError.notFound("Customer not found");
    if (isScreeningHit(row.screeningResult)) await deliverCustomerEvents(customerId);
    return toCustomerItem(row);
  }

  /** Every screening of the live company, newest first. */
  async history(companyId: string, customerId: string): Promise<ScreeningEntry[]> {
    await customerService.requireLive(customerId, companyId);
    return (await repo.listForCustomer(companyId, customerId)).map(toScreeningEntry);
  }

  /** The last screening of each of the company's customers among `ids`, for another service; an unknown id is left out, and a deleted one unless `withDeleted`. */
  async lastOf(companyId: string, ids: string[], withDeleted = false): Promise<PartyScreening[]> {
    const wanted = [...new Set(ids.filter(isUuid).map((id) => id.toLowerCase()))];
    if (wanted.length > SCREENING_AT_ONCE_MAX) throw APIError.invalidArgument(`At most ${SCREENING_AT_ONCE_MAX} companies at once.`);
    return (await repo.lastOf(companyId, wanted, withDeleted)).map(toPartyScreening);
  }

  /**
   * The company's customers whose last screening found a match or a possible match and whose name,
   * now or before a rename, reads as one of `nameKeys` (lib/screening screeningNameKey), deleted
   * ones too: a name typed by hand on a
   * Co-Loading shipment that reads as a company that matched is a match too (Review money M2). The
   * companies that matched are few, so they are read whole and their names compared here, the way
   * the typed names are made.
   */
  async matchedNamed(companyId: string, nameKeys: string[]): Promise<PartyScreening[]> {
    const wanted = new Set(nameKeys.filter((k) => typeof k === "string" && k !== ""));
    if (wanted.size > SCREENING_AT_ONCE_MAX) throw APIError.invalidArgument(`At most ${SCREENING_AT_ONCE_MAX} names at once.`);
    if (wanted.size === 0) return [];
    return (await repo.matchedOf(companyId)).flatMap((r) => {
      const read = [...new Set([r.companyName, ...r.formerNames].map(screeningNameKey))].filter((key) => wanted.has(key));
      return read.length > 0 ? [{ ...toPartyScreening(r), nameKeys: read }] : [];
    });
  }

  /** The matches a manager set back to clear in the period (Owl Council 4, m8). */
  async cleared(companyId: string, from: string, to: string | undefined, limit: number): Promise<ScreeningsCleared> {
    const [start, end] = [new Date(from), to ? new Date(to) : new Date()];
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) throw APIError.invalidArgument("The period must be two moments (ISO)");
    return repo.cleared(companyId, start, end, limit);
  }
}

export const screeningService = new ScreeningService();
