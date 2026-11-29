import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import type { MasterJobBox } from "../interfaces/interfaces";
import { masterJobBoxService } from "../services/masterJobBox.service";

interface MasterJobBoxesRequest {
  /** Master Jobs by id; unknown or deleted ones are left out. */
  ids?: string[] & MaxLen<50>;
  /** Master Jobs by their MCZ number (as typed: "MCZ00000030", "MCZCONSOL00000030"). */
  mczNumbers?: string[] & MaxLen<50>;
}

/**
 * Internal API of Warehouse Concept (Owl Council 2, L7 / W9): the Master Job as the box's one record -
 * its booking, Master B/L, vessel and container lines with the houses on each - for a warehouse
 * container made from one of its lines. READ ONLY. The company is the caller's.
 */
export const _internalMasterJobBoxes = api(
  { expose: false, auth: true, method: "POST", path: "/internal/shipments/master-jobs/boxes" },
  async ({ ids, mczNumbers }: MasterJobBoxesRequest): Promise<{ masterJobs: MasterJobBox[] }> => {
    return { masterJobs: await masterJobBoxService.boxes(getAuthData()!.companyID, { ids, mczNumbers }) };
  },
);

interface MasterJobSealBackRequest {
  masterJobId: string;
  containerNumber: string & MaxLen<50>;
  seal: string & MaxLen<50>;
}

/**
 * Internal API of Warehouse Concept (Owl Council 2, W9: the seal typed at the close never went back):
 * the seal recorded when the warehouse closed the box, onto the Master Job's container line - and so
 * onto the houses on it - as the user closing.
 */
export const _internalMasterJobSealBack = api(
  { expose: false, auth: true, method: "POST", path: "/internal/shipments/master-jobs/seal-back" },
  async ({ masterJobId, containerNumber, seal }: MasterJobSealBackRequest): Promise<{ mczNumber: string; previous: string }> => {
    const { companyID, userID } = getAuthData()!;
    return masterJobBoxService.sealBack(companyID, userID, masterJobId, containerNumber, seal);
  },
);
