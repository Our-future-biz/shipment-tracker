import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import type { MasterJobBox, SealBackAnswer, SealsBefore } from "../interfaces/interfaces";
import { masterJobBoxService } from "../services/masterJobBox.service";

interface MasterJobBoxesRequest {
  /** Master Jobs by id; unknown or deleted ones are left out. */
  ids?: string[] & MaxLen<50>;
  /** Master Jobs by their MCZ number (as typed: "MCZ00000030", "MCZCONSOL00000030"). */
  mczNumbers?: string[] & MaxLen<50>;
}

/**
 * Internal API of Warehouse (Owl Council 2, L7 / W9): the Master Job as the box's one record -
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
  /** The close was voided: this seal comes off the line instead, if the line still holds it. */
  takeOff?: boolean;
  /** With `takeOff`: what the office had there before the close wrote over it, put back in its place. */
  back?: SealsBefore;
}

/**
 * Internal API of Warehouse (Owl Council 2, W9: the seal typed at the close never went back):
 * the seal recorded when the warehouse closed the box, onto the Master Job's container line - and so
 * onto the houses on it - as the user closing. With `takeOff` it comes off there again, as the user
 * voiding the close, and what the office had there before (`back`) is there again.
 */
export const _internalMasterJobSealBack = api(
  { expose: false, auth: true, method: "POST", path: "/internal/shipments/master-jobs/seal-back" },
  async ({ masterJobId, containerNumber, seal, takeOff, back }: MasterJobSealBackRequest): Promise<SealBackAnswer> => {
    const { companyID, userID } = getAuthData()!;
    if (takeOff) return masterJobBoxService.sealOff(companyID, userID, masterJobId, containerNumber, seal, back);
    return masterJobBoxService.sealBack(companyID, userID, masterJobId, containerNumber, seal);
  },
);
