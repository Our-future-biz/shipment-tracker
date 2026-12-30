import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { masterJobService, type MasterJobSeen } from "../services/masterJob.service";
import type { MasterJobItem } from "../interfaces/interfaces";
import type { MasterJobFields } from "./masterJobUpdate.controller";

/**
 * The fields the new master job starts with may be sent along, checked as a save's before it is made: a
 * refused one leaves no master job behind. When the Master B/L's own master job is answered (reused: true)
 * none of them is written: save them onto it with masterJobUpdate.
 */
interface MasterJobCreateRequest extends MasterJobFields {
  /**
   * The Master B/L the master job is for (a pre-alert's reading): when a live master job of the
   * company has it already (letters and digits compared, any case), that one is answered instead of
   * a new one (reused: true); otherwise the new one holds it. Without it an empty master job is made.
   * At most 100 characters, checked by the service: the type counts bytes (lib/textLength).
   */
  masterBolNumber?: string & MaxLen<400>;
  /**
   * The shipments the new master job is made for (linked to it right after): it starts with each
   * field they all have filled in alike - Freight Mode, Trade Direction and the fields it writes onto
   * its houses, but never their Master B/L - and its number with the letters of that Load Type. Not
   * read with a Master B/L. Shipments that could not be linked to it refuse it, with the link's own
   * details (notLinked), before anything is made.
   */
  fromShipmentIds?: string[] & MaxLen<500>;
  /** The user said that the cancelled ones among fromShipmentIds go on it too; without it they are asked about (reason "cancelled"). */
  cancelledConfirmed?: boolean;
  /** The master job each of fromShipmentIds was on, null for none, as the screen showed it: one on another by now refuses it (reason "moved"). */
  expected?: MasterJobSeen[] & MaxLen<500>;
  /** The values were read off a document: a blank one is left out. */
  fromReading?: boolean;
}

interface MasterJobCreateResponse {
  masterJob: MasterJobItem;
  /** The master job had the Master B/L already: nothing was created. */
  reused: boolean;
}

// Creates a master job under the next free MCZ number - empty, or with what the shipments it is made
// for agree on - or, for a Master B/L, finds its own.
export const masterJobCreate = api(
  { expose: true, auth: true, method: "POST", path: "/master-jobs" },
  async (req: MasterJobCreateRequest): Promise<MasterJobCreateResponse> => {
    const auth = getAuthData()!;
    const { masterBolNumber, fromShipmentIds, cancelledConfirmed, expected, fromReading, ...fields } = req;
    return masterJobService.createForMasterBol(auth.companyID, masterBolNumber ?? "", auth.userID, fromShipmentIds ?? [], { fields, fromReading }, { editor: auth, cancelledConfirmed, expected });
  },
);
