import { isDangerousShipment } from "@/lib/cargo";
import { REQUIRED_DOCUMENT_TYPES, SAFETY_PAPERWORK_TYPES } from "@/lib/documentTypes";
import { freightKindOf } from "../[jobNumber]/_components/taskDefinitions";
import { goesThroughCustoms } from "../[jobNumber]/freightModeFields";

/** What of a shipment says which documents it needs. */
export type DocumentsJob = Parameters<typeof isDangerousShipment>[0] & {
  tradeDirection?: string | null;
  department?: string | null;
  freightMode?: string | null;
  mrn?: string | null;
  customsDeadline?: string | null;
  customsProcedure?: string | null;
};

/** Papers of a sea job alone: the others travel under a waybill or a CMR. */
const SEA_ONLY: readonly string[] = ["Bill of Lading", "Booking confirmation"];

/** Whether customs clears the job: not Community goods, and a Trucking job only once it has an MRN or a customs deadline. */
export const needsCustoms = (job: DocumentsJob): boolean => (job.customsProcedure ?? "").trim().toLowerCase() !== "c-goods" && goesThroughCustoms(job);

/**
 * Every document a shipment is expected to have; missing ones are flagged - on its Documents and Customs tabs and before
 * Billing. By how it travels: the Bill of Lading and the booking confirmation by sea, the CMR / POD by sea and by road.
 * The customs document only when it goes through customs; dangerous goods ask for the safety paperwork as well.
 */
export function requiredDocumentTypes(job: DocumentsJob): string[] {
  const kind = freightKindOf(job.tradeDirection, job.freightMode, job.department);
  const main = REQUIRED_DOCUMENT_TYPES.filter((type) => {
    if (SEA_ONLY.includes(type)) return kind === "sea";
    if (type === "CMR / POD") return kind === "sea" || kind === "road";
    return type !== "Customs document" || needsCustoms(job);
  });
  return isDangerousShipment(job) ? [...main, ...SAFETY_PAPERWORK_TYPES] : main;
}
