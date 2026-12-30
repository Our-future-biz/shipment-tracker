import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { masterJobService } from "../services/masterJob.service";
import type { MasterJobHouseItem } from "../interfaces/interfaces";

interface MasterJobHousesRequest {
  masterJobId: string;
}

interface MasterJobHousesResponse {
  houses: MasterJobHouseItem[];
  /** An air master job: the shipments weigh by their chargeable weight, not W/M */
  byChargeableWeight: boolean;
}

// The master job's live shipments with their freight tons (an air one's chargeable weight) and whether they are
// cancelled: what the invoicing service splits the master job's costs over. Refuses a master job that is not the company's.
export const _internalMasterJobHouses = api(
  { expose: false, auth: true, method: "GET", path: "/internal/shipments/master-jobs/:masterJobId/houses" },
  async ({ masterJobId }: MasterJobHousesRequest): Promise<MasterJobHousesResponse> => {
    const { houses, byChargeableWeight } = await masterJobService.splitHouses(masterJobId, getAuthData()!.companyID);
    return { houses: houses.map(({ shipmentId, jobNumber, freightTon, cancelled }) => ({ shipmentId, jobNumber, freightTon, cancelled })), byChargeableWeight };
  },
);
