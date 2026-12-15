import log from "encore.dev/log";
import { customers } from "~encore/clients";
import type { DepotSite } from "../lib/ltlDocs";

type CallAs = { userID: string; companyID: string; role: string };

/** A line haul's depot: the site on its leg and the partner whose site it is. */
export interface DepotRef {
  depotSiteId: string | null;
  haulierCustomerId: string | null;
}

/**
 * The partners' depot sites by site id, as the Customer Database has them now, so a line haul's drop
 * prints the depot's street (the leg keeps only its name, postcode and city). A partner whose sites
 * cannot be read is left out: its depot prints as the leg stores it.
 */
export async function depotSitesOf(refs: readonly DepotRef[], as?: CallAs): Promise<Map<string, DepotSite>> {
  const wanted = new Map<string, Set<string>>();
  for (const r of refs) {
    if (!r.depotSiteId || !r.haulierCustomerId) continue;
    wanted.set(r.haulierCustomerId, (wanted.get(r.haulierCustomerId) ?? new Set()).add(r.depotSiteId));
  }
  const out = new Map<string, DepotSite>();
  await Promise.all(
    [...wanted].map(async ([haulierId, siteIds]) => {
      try {
        const { data } = await customers.customerSiteList({ customerId: haulierId }, as ? { authData: as } : undefined);
        for (const s of data) if (siteIds.has(s.id)) out.set(s.id, { street: s.street, postcode: s.postcode, city: s.city });
      } catch (err) {
        log.warn(err, "trucking: depot sites not read", { haulierId });
      }
    }),
  );
  return out;
}
