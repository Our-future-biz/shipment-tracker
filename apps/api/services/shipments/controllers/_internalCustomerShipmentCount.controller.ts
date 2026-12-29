import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { shipmentService } from "../services/shipment.service";

interface CustomerShipmentCountRequest {
  customerId: string;
}

interface CustomerShipmentCountResponse {
  /** Live shipments of the customer in the caller's company. */
  count: number;
  /** The live shipments that name it as another party, by its record: how many, and as what ("Shipper"). */
  asParty: { count: number; roles: string[] };
}

/**
 * Internal API of the customers service: how many live shipments a customer has, and how many name
 * it as another party, asked before it is deleted - a customer its shipments still name is kept.
 */
export const _internalCustomerShipmentCount = api(
  { expose: false, auth: true, method: "GET", path: "/internal/shipments/customer-shipment-count/:customerId" },
  async ({ customerId }: CustomerShipmentCountRequest): Promise<CustomerShipmentCountResponse> => {
    const { companyID } = getAuthData()!;
    const [count, asParty] = await Promise.all([shipmentService.countOfCustomer(companyID, customerId), shipmentService.partyUseOf(companyID, customerId)]);
    return { count, asParty };
  },
);
