import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { customerRefsService } from "../services/customerRefs.service";
import type { CustomerContactRef, CustomerRef, NamedCustomerRef } from "../interfaces/interfaces";

interface CustomerRefsRequest {
  /** Customers of the caller's company; deleted ones are left out. */
  customerIds: string[] & MaxLen<2000>;
  /** Names typed by hand, as lib/screening screeningNameKey makes them: `named` answers the companies they read as. */
  nameKeys?: string[] & MaxLen<2000>;
}

interface CustomerRefsResponse {
  customers: CustomerRef[];
  /** The live contacts of those customers. */
  contacts: CustomerContactRef[];
  /** The live companies whose name, now or before a rename, reads as one of `nameKeys`. Left out when no names are asked. */
  named?: NamedCustomerRef[];
}

/**
 * Internal: the current names of customers and their contacts by id, for other services that keep
 * copies of them next to the id (shipments, quotes, …): to link old copies and to bring them up to
 * date (see topics.ts for the change events that keep them current afterwards). With `nameKeys`, also
 * the companies a name typed by hand reads as.
 */
export const _internalCustomerRefs = api(
  { expose: false, auth: true, method: "POST", path: "/internal/customers/refs" },
  async ({ customerIds, nameKeys }: CustomerRefsRequest): Promise<CustomerRefsResponse> => {
    const companyId = getAuthData()!.companyID;
    const refs = await customerRefsService.refs(companyId, customerIds);
    return nameKeys === undefined ? refs : { ...refs, named: await customerRefsService.named(companyId, nameKeys) };
  },
);
