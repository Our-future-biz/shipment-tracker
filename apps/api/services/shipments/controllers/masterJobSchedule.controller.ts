import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import type { MasterJobOnVessel, MasterJobScheduleSaved } from "../interfaces/interfaces";
import { masterJobScheduleService as service } from "../services/masterJobSchedule.service";

/** A new schedule's fields: a day "YYYY-MM-DD", a time "HH:MM", "" to clear one; one left out stays as it is. */
interface MasterJobScheduleInput {
  vessel?: string;
  voyage?: string;
  estimatedDeparture?: string;
  estimatedArrival?: string;
  etaWarehouse?: string;
  closingDate?: string;
  closingTime?: string;
  vgmClosing?: string;
  vgmClosingTime?: string;
  siClosing?: string;
  siClosingTime?: string;
  amsDeadline?: string;
  amsDeadlineTime?: string;
  isfDeadline?: string;
  isfDeadlineTime?: string;
}

interface MasterJobScheduleRequest {
  masterJobId: string;
  fields: MasterJobScheduleInput;
  /** The values the page showed of the fields sent ("" for none): another one by now refuses the save (aborted). */
  expected?: Record<string, string>;
  // MaxLen counts bytes and a Czech letter takes two: the limit in characters is the service's.
  reason?: string & MaxLen<2000>;
  /** Kept as "Rolled" on every shipment, with the reason. */
  rolled?: boolean;
}

/** Saves a carrier's new schedule on the master job and its shipments, with one reason in the history. */
export const masterJobScheduleSave = api(
  { expose: true, auth: true, method: "POST", path: "/master-jobs/:masterJobId/schedule" },
  async ({ masterJobId, ...input }: MasterJobScheduleRequest): Promise<MasterJobScheduleSaved> => service.save(masterJobId, getAuthData()!, input),
);

/** The other master jobs on the same vessel that have not left yet: a new schedule is offered for them too. */
export const masterJobsOnSameVessel = api(
  { expose: true, auth: true, method: "GET", path: "/master-jobs/:masterJobId/same-vessel" },
  async ({ masterJobId }: { masterJobId: string }): Promise<{ masterJobs: MasterJobOnVessel[] }> => ({
    masterJobs: await service.onSameVessel(masterJobId, getAuthData()!.companyID),
  }),
);
