import { APIError } from "encore.dev/api";
import type { Actor } from "../../../lib/rbac";
import { isUuid } from "../../../lib/uuid";
import { claimService } from "./claim.service";
import { commentService } from "./comment.service";

/** An exception recorded on a Trucking consignment of the job (Owl Council 3, S5). */
export interface TruckingExceptionToJob {
  shipmentId: string;
  exceptionId: string;
  /** DAMAGE | SHORTAGE | OVERAGE | FAILED_DELIVERY | WAITING_TIME | REDELIVERY | NO_SHOW | OTHER */
  kind: string;
  /** A failed delivery's reason: REFUSED_DAMAGED (the goods were refused as damaged) opens a claim as a damage does */
  failedReason: string | null;
  label: string;
  consignmentRef: string;
  pieces: number | null;
  note: string;
}

export interface TruckingExceptionToJobResult {
  /** false when the job was told before (a send repeated) */
  posted: boolean;
  /** A damage or shortage: the job's cargo claim it opened or was added to; null for none. */
  claimId: string | null;
  /** true when that claim was opened by this exception, false when it is the job's open one */
  claimOpened: boolean;
}

export const TRUCKING_EXCEPTION_KINDS = ["DAMAGE", "SHORTAGE", "OVERAGE", "FAILED_DELIVERY", "WAITING_TIME", "REDELIVERY", "NO_SHOW", "OTHER"];

/** The cargo state of the claim an exception opens on its job; null when it opens none. */
export function cargoStateOf(kind: string, failedReason: string | null): "Damaged" | "Incomplete" | null {
  if (kind === "DAMAGE" || (kind === "FAILED_DELIVERY" && failedReason === "REFUSED_DAMAGED")) return "Damaged";
  if (kind === "SHORTAGE") return "Incomplete";
  return null;
}

/**
 * An exception recorded in Trucking reaches its job: a damage or a shortage (or goods refused as damaged)
 * opens a cargo claim on the job, or is added to its open one; then the exception is posted to the job's chat
 * as the one who recorded it, tagging its people. Once per exception: a send repeated opens and posts nothing
 * more, and answers with the claim it is on.
 */
export async function truckingExceptionToJob(actor: Actor, req: TruckingExceptionToJob): Promise<TruckingExceptionToJobResult> {
  if (!isUuid(req.exceptionId)) throw APIError.invalidArgument("The exception must be given by its id");
  if (!TRUCKING_EXCEPTION_KINDS.includes(req.kind)) throw APIError.invalidArgument(`kind must be one of: ${TRUCKING_EXCEPTION_KINDS.join(", ")}`);
  if (req.pieces !== null && (!Number.isInteger(req.pieces) || req.pieces < 0)) throw APIError.invalidArgument("pieces must be a whole number");
  const exceptionId = req.exceptionId.toLowerCase();
  const told = await commentService.truckingExceptionTold(req.shipmentId, actor.companyID, exceptionId);
  const cargoState = cargoStateOf(req.kind, req.failedReason);
  const note = `${req.label} on ${req.consignmentRef}${req.pieces ? `, ${req.pieces} colli` : ""}${req.note.trim() ? `: ${req.note.trim()}` : ""}`;
  const claim = cargoState ? await claimService.truckingCargoClaim(actor, { truckingExceptionId: exceptionId, shipmentId: req.shipmentId, cargoState, note }, told) : null;
  const posted = told
    ? false
    : await commentService.postTruckingExceptionNotice(
        req.shipmentId,
        actor.companyID,
        actor.userID,
        { kind: req.kind, label: req.label, consignmentRef: req.consignmentRef, pieces: req.pieces, note: req.note, claim: claim ? (claim.opened ? "opened" : "joined") : null },
        exceptionId,
      );
  return { posted, claimId: claim?.claimId ?? null, claimOpened: claim?.opened ?? false };
}
