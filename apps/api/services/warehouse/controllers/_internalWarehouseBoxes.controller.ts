import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { containerService } from "../services/container.service";
import type { MasterJobBoxStanding, MasterJobContainer, WarehouseMasterJobBox } from "../interfaces/records.interfaces";

interface WarehouseBoxesRequest {
  /** The Master Jobs asked about; ids that are not uuids are left out. */
  masterJobIds: string[] & MaxLen<50>;
}

interface WarehouseBoxesResponse {
  boxes: WarehouseMasterJobBox[];
}

// Internal API of the warehouse for Co-Loading (Test Council S5-Q4, answer (b)): the export boxes made
// from these Master Jobs with the VGM as sent - "Mark VGM as sent" was recorded on the warehouse box
// only, while the sailing's Master Job card shows the VGM closing. READ ONLY. The company is the caller's.
export const _internalWarehouseBoxes = api(
  { expose: false, auth: true, method: "POST", path: "/internal/warehouse/master-job-boxes" },
  async ({ masterJobIds }: WarehouseBoxesRequest): Promise<WarehouseBoxesResponse> => {
    return containerService.masterJobBoxes(getAuthData()!.companyID, masterJobIds);
  },
);

interface ContainersOfMasterJobsRequest {
  /** The Master Jobs asked about; ids that are not uuids are left out. */
  masterJobIds: string[] & MaxLen<50>;
}

interface ContainersOfMasterJobsResponse {
  containers: MasterJobContainer[];
}

// Internal API of the warehouse for Shipments (the owner's decision, 25 Dec 2026): a Master Job a warehouse
// container was made from is not deleted, and the refusal names the container. Every container made from these
// Master Jobs that is not deleted - import and export, gone out too. READ ONLY. The company is the caller's.
export const _internalContainersOfMasterJobs = api(
  { expose: false, auth: true, method: "POST", path: "/internal/warehouse/master-job-containers" },
  async ({ masterJobIds }: ContainersOfMasterJobsRequest): Promise<ContainersOfMasterJobsResponse> => {
    return containerService.containersOfMasterJobs(getAuthData()!.companyID, masterJobIds);
  },
);

// Internal API of the warehouse for a Master Job's Tracking tab (Council Outlay 17, B3): where each container made
// from it stands. READ ONLY. The company is the caller's.
export const _internalMasterJobBoxesStanding = api(
  { expose: false, auth: true, method: "POST", path: "/internal/warehouse/master-job-boxes-standing" },
  async ({ masterJobId }: { masterJobId: string }): Promise<{ boxes: MasterJobBoxStanding[] }> => ({
    boxes: await containerService.boxesStanding(getAuthData()!.companyID, masterJobId),
  }),
);
