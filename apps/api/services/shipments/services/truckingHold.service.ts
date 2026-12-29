import { APIError, ErrCode } from "encore.dev/api";
import log from "encore.dev/log";
import { trucking } from "~encore/clients";
import { asCompany } from "../../../lib/internalCall";
import { isCancelling } from "../lib/fieldDefaults";
import { TRUCKING_HOLD_UNCHECKED, truckingHoldRefusal, type HeldConsignment } from "../lib/truckingHold";

/** A job as it is and the fields a write sets on it (only the two the check is about). */
interface JobWrite {
  status?: string | null;
  customerId?: string | null;
}

/** Trucking could not be reached: down, or no answer in time (any failure that is not Trucking's own answer). */
const unreachable = (err: unknown) => !(err instanceof APIError) || err.code === ErrCode.Unavailable || err.code === ErrCode.DeadlineExceeded;

/**
 * Refuses a write that cancels the job or changes its customer while Trucking still has a consignment
 * of it it has not finished with (lib/truckingHold). Trucking is asked only for such a write, as the
 * job's company. Trucking's availability must not block work elsewhere: when it
 * cannot be asked, the write goes through. A Trucking that can't be reached is logged as a warning; any
 * other failure of the call (a refusal or a fault of the endpoint) as an error, for someone to look at.
 */
export async function assertNoTruckingHold(companyId: string, shipmentId: string, existing: Required<JobWrite>, data: JobWrite): Promise<void> {
  const cancelling = "status" in data && isCancelling(existing.status, data.status);
  const newCustomerId = "customerId" in data ? (data.customerId ?? null) : (existing.customerId ?? null);
  const customerChanging = newCustomerId !== (existing.customerId ?? null);
  if (!cancelling && !customerChanging) return;
  await refuseWhileHeld(companyId, shipmentId, { cancelling, customerChanging, newCustomerId });
}

/**
 * Refuses deleting a job while Trucking has a consignment of it in work, as cancelling the job is refused: a loaded
 * one would be left with no job to bill.
 */
export const assertDeletableInTrucking = (companyId: string, shipmentId: string): Promise<void> =>
  refuseWhileHeld(companyId, shipmentId, { cancelling: true, customerChanging: false, newCustomerId: null });

async function refuseWhileHeld(companyId: string, shipmentId: string, change: Parameters<typeof truckingHoldRefusal>[0]): Promise<void> {
  const { cancelling, customerChanging } = change;
  let held: HeldConsignment[];
  try {
    ({ consignments: held } = await trucking._internalTruckingJobConsignments({ shipmentId }, asCompany(companyId)));
  } catch (err) {
    if (unreachable(err)) log.warn(err, `trucking hold: ${TRUCKING_HOLD_UNCHECKED}`, { shipmentId, cancelling, customerChanging });
    else log.error(err, `trucking hold: Trucking's job consignments call failed; ${TRUCKING_HOLD_UNCHECKED}`, { shipmentId, cancelling, customerChanging });
    return;
  }
  const refusal = truckingHoldRefusal(change, held);
  if (refusal) throw APIError.failedPrecondition(refusal);
}
