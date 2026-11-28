import { api, APIError } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { isUuid } from "../../../lib/uuid";
import { customerPodsOf, podsOfferedToCustomers, type CustomerPod } from "../lib/customerPods";
import { truckingSwitchService } from "../services/truckingSwitch.service";
import { consignmentRepository } from "../repositories/consignment.repository";
import { truckingDocumentRepository } from "../repositories/truckingDocument.repository";

/**
 * Internal API for Shipments (Owl Council 3, S5): the PODs of a job's consignments its customer may download from
 * the tracking link - stamped, checked by our team, not voided, not replaced, the consignment not cancelled.
 * Asked as the company's service identity: the customer's page has no login.
 */
export const _internalCustomerPods = api(
  { expose: false, auth: true, method: "POST", path: "/internal/trucking/customer-pods" },
  async ({ shipmentId }: { shipmentId: string }): Promise<{ pods: CustomerPod[] }> => {
    if (!isUuid(shipmentId)) throw APIError.invalidArgument("The job must be given by its id");
    const { userID, companyID: companyId, role } = getAuthData()!;
    // A company never switched to Trucking has only prototype records: none of them reaches a customer (Test Council X-05).
    if (!podsOfferedToCustomers(await truckingSwitchService.access({ userID, companyID: companyId, role }))) return { pods: [] };
    const consignments = await consignmentRepository.forShipment(companyId, shipmentId.toLowerCase());
    const pods = await truckingDocumentRepository.podsOf(
      companyId,
      consignments.map((c) => c.id),
    );
    return { pods: customerPodsOf(consignments, pods) };
  },
);
