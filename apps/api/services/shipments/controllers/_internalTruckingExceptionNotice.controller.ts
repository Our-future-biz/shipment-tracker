import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { requireRole } from "../../../lib/rbac";
import type { TruckingExceptionToJobResult } from "../interfaces/interfaces";
import { truckingExceptionToJob } from "../services/truckingException.service";

interface TruckingExceptionNoticeRequest {
  shipmentId: string;
  /** The Trucking exception: the same id sent again opens and posts nothing more. */
  exceptionId: string;
  /** DAMAGE | SHORTAGE | OVERAGE | FAILED_DELIVERY | WAITING_TIME | REDELIVERY | NO_SHOW | OTHER */
  kind: string & MaxLen<30>;
  /** A failed delivery's reason: REFUSED_DAMAGED (the goods were refused as damaged) opens a claim as a damage does */
  failedReason: (string & MaxLen<30>) | null;
  /** What it is in words ("Damage", "Waiting time 45 min") */
  label: string & MaxLen<300>;
  /** The consignment it was recorded on (TCZ…) */
  consignmentRef: string & MaxLen<50>;
  pieces: number | null;
  note: string & MaxLen<2000>;
}

/**
 * Internal API of the trucking service (Owl Council 3, S5): an exception recorded on a consignment reaches
 * its job - a damage or a shortage opens a cargo claim on the job, or is added to its open one, and the
 * exception is posted to the job's chat as the one who recorded it, tagging its Person in Charge, Holiday
 * Cover and Sales Person (resolved here from the shipment as stored). Delivered at least once: the
 * exception's id makes a second delivery open and post nothing more.
 */
export const _internalTruckingExceptionNotice = api(
  { expose: false, auth: true, method: "POST", path: "/internal/shipments/:shipmentId/trucking-exception-notice" },
  async (req: TruckingExceptionNoticeRequest): Promise<TruckingExceptionToJobResult> => truckingExceptionToJob(requireRole(), req),
);
