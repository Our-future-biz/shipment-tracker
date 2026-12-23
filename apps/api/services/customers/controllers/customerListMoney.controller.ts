import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { shipmentFinancialsService } from "../services/shipmentFinancials.service";
import type { CustomerListMoney } from "../interfaces/interfaces";

interface CustomerListMoneyResponse {
  /** One per company of the Customer Database. */
  items: CustomerListMoney[];
}

// Revenue and profit of every company of the Customer Database list, as each one's own page works them out.
export const customerListMoney = api(
  { expose: true, auth: true, method: "GET", path: "/customers/list-money" },
  async (): Promise<CustomerListMoneyResponse> => ({ items: await shipmentFinancialsService.forList(getAuthData()!.companyID) }),
);
