import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { coLoadingAgentService } from "../services/coLoadingAgent.service";
import { masterJobService } from "../services/masterJob.service";
import { shipmentService } from "../services/shipment.service";

interface CustomerShipmentCountRequest {
  customerId: string;
}

interface CustomerShipmentCountResponse {
  /** Live shipments of the customer in the caller's company. */
  count: number;
  /** The live shipments that name it as another party, by its record: how many, and as what ("Shipper"). */
  asParty: { count: number; roles: string[] };
  /** The live master jobs that name it as Shipper or Consignee, by its record: their numbers, and as what. */
  onMasterJobs: { mczNumbers: string[]; roles: string[] };
  /** As a handling agent in Co-Loading: the services that name it, and its bookings waiting for an answer. */
  asAgent: { services: number; bookings: number };
}

/**
 * Internal API of the customers service: how many live shipments a customer has, and how many name
 * it as another party, asked before it is deleted - a customer its shipments or master jobs still name is kept, and
 * so is a handling agent a Co-Loading service names or whose bookings wait.
 */
export const _internalCustomerShipmentCount = api(
  { expose: false, auth: true, method: "GET", path: "/internal/shipments/customer-shipment-count/:customerId" },
  async ({ customerId }: CustomerShipmentCountRequest): Promise<CustomerShipmentCountResponse> => {
    const { companyID } = getAuthData()!;
    const [count, asParty, onMasterJobs, asAgent] = await Promise.all([
      shipmentService.countOfCustomer(companyID, customerId),
      shipmentService.partyUseOf(companyID, customerId),
      masterJobService.partyUseOf(companyID, customerId),
      coLoadingAgentService.agentUseOf(customerId, companyID),
    ]);
    return { count, asParty, onMasterJobs, asAgent };
  },
);
