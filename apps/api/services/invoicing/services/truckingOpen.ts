import log from "encore.dev/log";
import { trucking } from "~encore/clients";

/**
 * Whether the caller's company works in Trucking today (Owl Council 3, T6): switched on by a superadmin, its cut-over
 * day come. Asked of Trucking as the caller; not knowing is "no" - the page is never failed for it.
 */
export async function truckingOpenForCaller(): Promise<boolean> {
  try {
    return (await trucking._internalTruckingSwitchState({})).open;
  } catch (err) {
    log.warn(err, "invoicing: Trucking's switch not read");
    return false;
  }
}
