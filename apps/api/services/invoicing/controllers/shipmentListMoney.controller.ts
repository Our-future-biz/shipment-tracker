import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { shipmentListMoney } from "../services/shipmentListMoney.service";
import type { ShipmentListMoney } from "../interfaces/interfaces";

interface ShipmentListMoneyRequest {
  /** The shipments of the list, at most as many as it loads */
  shipmentIds: string[] & MaxLen<200>;
}

// The money columns of the Shipments list, as each job's Costs Breakdown works them out: for a manager of every job,
// for Sales of their own, for anybody else none (lib/salesPolicy jobProfitScope). Fixes no rate.
export const shipmentListMoneyGet = api(
  { expose: true, auth: true, method: "POST", path: "/invoicing/shipment-list-money" },
  async ({ shipmentIds }: ShipmentListMoneyRequest): Promise<ShipmentListMoney> => shipmentListMoney(getAuthData()!, shipmentIds),
);
