import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { masterJobService } from "../services/masterJob.service";

interface MasterJobDeleteRequest {
  masterJobId: string;
  /** Its updatedAt as the caller saw it: changed by anybody since, it is refused (aborted). Without it that is not asked. */
  unchangedSince?: string;
}

interface MasterJobDeleteResponse {
  ok: boolean;
}

// Deletes an empty master job only: with a shipment, a cost or a document it is refused (failed_precondition),
// saying what it has. Open to whoever may edit one. The row is kept (deletedAt), so its number is never reused.
export const masterJobDelete = api(
  { expose: true, auth: true, method: "DELETE", path: "/master-jobs/:masterJobId" },
  async (req: MasterJobDeleteRequest): Promise<MasterJobDeleteResponse> => {
    const auth = getAuthData()!;
    await masterJobService.deleteEmpty(req.masterJobId, auth.companyID, auth.userID, req.unchangedSince);
    return { ok: true };
  },
);
