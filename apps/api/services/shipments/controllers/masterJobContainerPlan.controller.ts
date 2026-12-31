import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import type { MasterJobContainerNumberGiven, MasterJobContainerPlan, PlannedContainer, PlannedContainerInput } from "../interfaces/interfaces";
import { masterJobContainerPlanService as service } from "../services/masterJobContainerPlan.service";

/** The containers planned on a master job, before they have a number and after. */
export const masterJobContainerPlan = api(
  { expose: true, auth: true, method: "GET", path: "/master-jobs/:masterJobId/container-plan" },
  async ({ masterJobId }: { masterJobId: string }): Promise<MasterJobContainerPlan> => service.get(masterJobId, getAuthData()!),
);

interface MasterJobContainerPlanSaveRequest {
  masterJobId: string;
  /** The whole plan, in order; a container left out of it goes */
  rows: PlannedContainerInput[] & MaxLen<200>;
  /** The plan the page started from: another one by now refuses the save */
  expected: PlannedContainer[] & MaxLen<200>;
}

/** Saves the plan; answers it as it is now. */
export const masterJobContainerPlanSave = api(
  { expose: true, auth: true, method: "PUT", path: "/master-jobs/:masterJobId/container-plan" },
  async ({ masterJobId, rows, expected }: MasterJobContainerPlanSaveRequest): Promise<MasterJobContainerPlan> => {
    await service.save(masterJobId, getAuthData()!, rows, expected);
    return service.get(masterJobId, getAuthData()!);
  },
);

interface MasterJobPlannedContainerNumberRequest {
  masterJobId: string;
  rowId: string;
  containerNumber: string & MaxLen<40>;
  sealNumber: string & MaxLen<100>;
}

/** Gives a planned container its number: it is then in Container Details and on its shipments too. Answers the plan as it is now, and what a container that was there already keeps of its own. */
export const masterJobPlannedContainerNumber = api(
  { expose: true, auth: true, method: "PUT", path: "/master-jobs/:masterJobId/container-plan/:rowId/number" },
  async ({ masterJobId, rowId, containerNumber, sealNumber }: MasterJobPlannedContainerNumberRequest): Promise<MasterJobContainerNumberGiven> => {
    const notWritten = await service.giveNumber(masterJobId, getAuthData()!, rowId, containerNumber, sealNumber);
    return { ...(await service.get(masterJobId, getAuthData()!)), notWritten };
  },
);
