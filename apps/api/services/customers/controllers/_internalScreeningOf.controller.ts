import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { screeningService } from "../services/screening.service";
import type { PartyScreening } from "../interfaces/interfaces";

/**
 * Internal: the last sanctions screening of the caller's company's customers by id (Owl Council 2,
 * C9), for Shipments to flag a Co-Loading sailing that carries a party not screened or one that
 * matched. Unknown ones are left out, and deleted ones unless `withDeleted`: a sailing's party stays
 * the company it was screened as. With `nameKeys` - names typed by hand on shipments,
 * as lib/screening screeningNameKey makes them - also `named`: the companies, deleted ones too, whose
 * name - now or before a rename - reads the same and whose last screening found a match or a possible match, a match of that name too (Review
 * money M2). Left out when no names are asked.
 */
export const _internalScreeningOf = api(
  { expose: false, auth: true, method: "POST", path: "/internal/customers/screening-of" },
  async ({ customerIds, nameKeys, withDeleted }: { customerIds: string[] & MaxLen<2000>; nameKeys?: string[] & MaxLen<2000>; withDeleted?: boolean }): Promise<{ parties: PartyScreening[]; named?: PartyScreening[] }> => {
    const companyId = getAuthData()!.companyID;
    const parties = await screeningService.lastOf(companyId, customerIds, withDeleted === true);
    return nameKeys === undefined ? { parties } : { parties, named: await screeningService.matchedNamed(companyId, nameKeys) };
  },
);
