import { api } from "encore.dev/api";
import type { MaxLen, MinLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import type { MasterJobBoxFreeTime, MasterJobTrackedBoxes } from "../interfaces/interfaces";
import { masterJobTrackedBoxesService as service } from "../services/masterJobTrackedBoxes.service";

/** A master job's containers with their milestones, free time and what the warehouse knows of them. */
export const masterJobBoxes = api(
  { expose: true, auth: true, method: "GET", path: "/master-jobs/:masterJobId/boxes" },
  async ({ masterJobId }: { masterJobId: string }): Promise<MasterJobTrackedBoxes> => service.get(masterJobId, getAuthData()!),
);

interface BoxSeenDay {
  containerNumber: string;
  /** The day the page showed, "" for none: another one by now refuses the save (aborted). */
  seen: string;
}

interface MasterJobBoxMilestoneRequest {
  masterJobId: string;
  /** discharged | terminal_out | hub_arrived | empty_returned */
  kind: string;
  /** YYYY-MM-DD; "" takes it back, with a reason. */
  day: string;
  // MaxLen counts bytes and a Czech letter takes two: the limit in characters is the service's.
  reason?: string & MaxLen<2000>;
  boxes: BoxSeenDay[] & MinLen<1> & MaxLen<500>;
}

/** Records a milestone of containers on every shipment in them; answers the containers as they are now. */
export const masterJobBoxMilestoneSet = api(
  { expose: true, auth: true, method: "PUT", path: "/master-jobs/:masterJobId/boxes/milestone" },
  async ({ masterJobId, ...input }: MasterJobBoxMilestoneRequest): Promise<MasterJobTrackedBoxes> => {
    await service.setMilestone(masterJobId, getAuthData()!, input);
    return service.get(masterJobId, getAuthData()!);
  },
);

interface BoxSeenFreeTime {
  containerNumber: string;
  /** The free time the page showed: another one by now refuses the save (aborted). */
  seen: MasterJobBoxFreeTime;
}

interface MasterJobBoxFreeTimeRequest {
  masterJobId: string;
  /** null: not known. */
  freeTimeDays: number | null;
  freeTimeFrom: string;
  /** YYYY-MM-DD; "" when the carrier stated none. */
  lastFreeDayStated: string;
  boxes: BoxSeenFreeTime[] & MinLen<1> & MaxLen<500>;
}

/** Sets the free time of containers, one for all the shipments in each; answers the containers as they are now. */
export const masterJobBoxFreeTimeSet = api(
  { expose: true, auth: true, method: "PUT", path: "/master-jobs/:masterJobId/boxes/free-time" },
  async ({ masterJobId, ...input }: MasterJobBoxFreeTimeRequest): Promise<MasterJobTrackedBoxes> => {
    await service.setFreeTime(masterJobId, getAuthData()!, input);
    return service.get(masterJobId, getAuthData()!);
  },
);
