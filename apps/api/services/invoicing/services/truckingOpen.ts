import log from "encore.dev/log";
import { trucking } from "~encore/clients";

/**
 * Whether finance of the caller's company reads Trucking's haulier invoices and haulier costs (Owl Council 3, T6):
 * once a superadmin has switched the company On at some time - also before its cut-over day (the rehearsal's real
 * orders are real costs for the month-end) and after a switch Off, while approved invoices are still to pay (Test
 * Council S13-Q2). A company never switched On sees none, as before. Asked of Trucking as the caller; not knowing
 * is "no" - the page is never failed for it.
 */
export async function truckingOpenForCaller(): Promise<boolean> {
  try {
    const state = await trucking._internalTruckingSwitchState({});
    return state.everOn ?? state.open;
  } catch (err) {
    log.warn(err, "invoicing: Trucking's switch not read");
    return false;
  }
}
