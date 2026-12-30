// How a job, or a master job, travels, and the words that go with it. Pure.

import { isAirFreight } from "./chargeBasis";
import { isDeliveryDated } from "./deliveryDated";

/** What says how a job travels and whether it is Trucking's; a bare string is its Freight Mode. */
export interface JobMode {
  freightMode?: string | null;
  tradeDirection?: string | null;
  department?: string | null;
  mrn?: string | null;
  customsDeadline?: string | null;
}
export type ModeArg = JobMode | string | null | undefined;
export const jobOf = (m: ModeArg): JobMode => (m !== null && typeof m === "object" ? m : { freightMode: m });

/**
 * A Trucking job: a Domestic job or one of the Road Department (lib/deliveryDated), as the server's
 * lib/trackingEvents isTruckingJob decides it.
 */
export const isTruckingJob = (m: ModeArg): boolean => isDeliveryDated(jobOf(m));

/**
 * A job that goes by road: a Trucking job, or one whose Freight Mode says road - the server's rule
 * (lib/trackingEvents freightKindOf), which the managers' cockpit and the Tracking tab go by. Road
 * comes first there too: a Domestic job is road whatever its Freight Mode says.
 */
export const isRoadJob = (m: ModeArg): boolean => {
  const job = jobOf(m);
  return isTruckingJob(job) || /road/i.test(job.freightMode ?? "");
};

/** Air, unless the job goes by road. */
export const isAirJob = (m: ModeArg): boolean => !isRoadJob(m) && isAirFreight(jobOf(m).freightMode);

/** An air job's names for rows whose sea name says Vessel, BoL or Port. */
export const AIR_LABELS: Readonly<Record<string, string>> = {
  vessel: "Flight",
  houseBolNumber: "HAWB Number",
  houseBolType: "HAWB Type",
  masterBolNumber: "MAWB Number",
  masterBolType: "MAWB Type",
  pol: "Airport of Departure",
  pod: "Airport of Destination",
  // The carrier of an air job is an airline.
  shippingLine: "Airline / Coloader",
  bolDraft: "AWB Draft",
  // The house air waybill is released, not a bill of lading (mock council S4-3).
  houseBolRelease: "HAWB Release",
};

/** A row's name in the words of the job's (or master job's) freight mode: on air its AIR_LABELS name, else `sea`. */
export const modeLabel = (key: string, sea: string, mode: ModeArg): string => (isAirJob(mode) ? (AIR_LABELS[key] ?? sea) : sea);
