import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { haulierService } from "../services/haulier.service";

interface HaulierOpenWorkRequest {
  customerId: string;
}

interface HaulierOpenWorkResponse {
  /** Its trips not done and not cancelled */
  openTrips: number;
  /** Its partner deliveries (legs given to it with no trip) not done */
  openLegs: number;
  /** Its invoices and credit notes not rejected and not paid or settled */
  unpaidInvoices: number;
  /**
   * Its trips done, full trucks cancelled with a haulier cancellation charge and partner deliveries delivered that no
   * invoice names yet: its invoice for them could not be entered once it is deleted
   */
  notInvoiced: number;
}

/**
 * Internal API of the Customer Database's delete (mock test TRC-1496): what a company still has open in Trucking as a
 * haulier, in the caller's company. All 0 when Trucking has nothing of it.
 */
export const _internalHaulierOpenWork = api(
  { expose: false, auth: true, method: "GET", path: "/internal/trucking/hauliers/:customerId/open-work" },
  async ({ customerId }: HaulierOpenWorkRequest): Promise<HaulierOpenWorkResponse> => {
    return haulierService.openWork(getAuthData()!.companyID, customerId);
  },
);
