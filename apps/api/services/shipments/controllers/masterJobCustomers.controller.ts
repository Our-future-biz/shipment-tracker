import { api } from "encore.dev/api";
import type { MaxLen, MinLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import type { MasterJobCustomersRecorded, MasterJobCustomersToTell } from "../interfaces/interfaces";
import { masterJobCustomersService as service } from "../services/masterJobCustomers.service";

/** The customers of a master job's shipments: whom to tell, what they were last told and what it is now. */
export const masterJobCustomersToTell = api(
  { expose: true, auth: true, method: "GET", path: "/master-jobs/:masterJobId/customers-to-tell" },
  async ({ masterJobId }: { masterJobId: string }): Promise<MasterJobCustomersToTell> => service.toTell(masterJobId, getAuthData()!.companyID),
);

interface ToldCustomerInput {
  shipmentId: string;
  /** A kind of customer notice: arrival_notice, eta_change, rolled, status… */
  kind: string;
  /** "customer" or "consignee". */
  party: string;
  /** That company's name as the page showed it: with another one on the shipment by now nothing is recorded. Left out: not asked. */
  shownTo?: string;
  /** The dates they were told (YYYY-MM-DD, null for none), as the page showed them. */
  dates: { etaPod: string | null; etaWarehouse: string | null; plannedDelivery: string | null };
  /** The id of the notice the person was shown as telling the same already, "" for none. */
  seenTold: string;
}

interface MasterJobCustomersRecordRequest {
  masterJobId: string;
  /** email | phone | other */
  channel: string & MinLen<1>;
  // MaxLen counts bytes and a Czech letter takes two: the limit in characters is the service's.
  note?: string & MaxLen<4000>;
  told: ToldCustomerInput[] & MinLen<1> & MaxLen<500>;
}

/** Somebody says these customers were told: a notice on each shipment. One refused is answered with why; the others are recorded. */
export const masterJobCustomersRecord = api(
  { expose: true, auth: true, method: "POST", path: "/master-jobs/:masterJobId/customer-notices" },
  async ({ masterJobId, ...input }: MasterJobCustomersRecordRequest): Promise<MasterJobCustomersRecorded> => {
    const { companyID, userID } = getAuthData()!;
    return service.record(masterJobId, companyID, userID, input);
  },
);
