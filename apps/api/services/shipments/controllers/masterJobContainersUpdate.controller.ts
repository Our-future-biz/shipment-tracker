import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { masterJobService } from "../services/masterJob.service";
import type { MasterJobContainerDifference, MasterJobContainerLine, MasterJobItem, MasterJobShipmentItem } from "../interfaces/interfaces";

interface RenamedContainer {
  from: string & MaxLen<200>;
  to: string & MaxLen<200>;
}

interface MasterJobContainersUpdateRequest {
  masterJobId: string;
  containers: MasterJobContainerLine[] & MaxLen<500>;
  /**
   * The containers the page started from: they are saved only while the master job still has these, else the
   * request is refused with code aborted, details { containers } as they are now, and nothing is stored. Without them (an
   * old page) a save that would take off a container or a seal is refused the same way. Not stored.
   */
  expectedContainers?: MasterJobContainerLine[] & MaxLen<500>;
  /**
   * Corrected container numbers, from the one in expectedContainers to the one in containers: the same container,
   * so the shipments keep its cargo figures and free days. A line sent back with its id and another number is one too.
   */
  renamed?: RenamedContainer[] & MaxLen<500>;
}

interface MasterJobContainersUpdateResponse {
  masterJob: MasterJobItem;
  containers: MasterJobContainerLine[];
  shipments: MasterJobShipmentItem[];
  /** Where a container is not the same on the shipment it was given to, now that it is saved: the ones deleted there got nothing. */
  containerDifferences: MasterJobContainerDifference[];
}

// Replaces the master BL's containers and their house assignments, then copies
// each house's assigned containers onto it.
export const masterJobContainersUpdate = api(
  { expose: true, auth: true, method: "PUT", path: "/master-jobs/:masterJobId/containers" },
  async (req: MasterJobContainersUpdateRequest): Promise<MasterJobContainersUpdateResponse> => {
    const auth = getAuthData()!;
    return masterJobService.setContainers(req.masterJobId, auth.companyID, req.containers, auth.userID, auth, req.expectedContainers, req.renamed);
  },
);
