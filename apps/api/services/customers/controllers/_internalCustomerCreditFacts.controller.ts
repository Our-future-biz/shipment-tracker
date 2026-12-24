import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import type { CustomerCreditFacts } from "../interfaces/interfaces";
import { creditFactsService } from "../services/creditFacts.service";

interface CreditFactsRequest {
  customerIds: string[] & MaxLen<2000>;
}

interface CreditFactsResponse {
  customers: CustomerCreditFacts[];
}

// Internal API of the quotes service (the Sales managers' cockpit, Council Outlay 6 D17): what the
// quoted customers owe (services/creditFacts.service).
export const _internalCustomerCreditFacts = api(
  { expose: false, auth: true, method: "POST", path: "/internal/customers/credit-facts" },
  async ({ customerIds }: CreditFactsRequest): Promise<CreditFactsResponse> => {
    return { customers: await creditFactsService.factsOf(getAuthData()!.companyID, customerIds) };
  },
);

interface OwedByHandRequest {
  ids: string[] & MaxLen<2000>;
}

interface OwedByHandResponse {
  /** One per customer and currency something is owed in */
  owed: { customerId: string; currency: string; amount: number }[];
}

// Internal: what customers owe on entries typed by hand into their invoice lists, which Invoicing does not know (By
// customer on Accounts Receivable counts them to the credit limit, as the customer's page does).
export const _internalCustomerOwedByHand = api(
  { expose: false, auth: true, method: "POST", path: "/internal/customers/owed-by-hand" },
  async ({ ids }: OwedByHandRequest): Promise<OwedByHandResponse> => ({ owed: await creditFactsService.owedByHand(getAuthData()!.companyID, ids) }),
);
