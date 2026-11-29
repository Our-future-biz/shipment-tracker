import log from "encore.dev/log";
import { trucking } from "~encore/clients";
import { seesTruckingConcept } from "../lib/supplierCosts";

/**
 * Whether finance of the caller's company reads Trucking's haulier invoices and haulier costs (Owl Council 3, T6):
 * once a superadmin has switched the company On at some time - also before its cut-over day (the rehearsal's real
 * orders are real costs for the month-end) and after a switch Off, while approved invoices are still to pay (Test
 * Council S13-Q2). A company never switched On sees none, as before. Asked of Trucking as the caller.
 *
 * Null when Trucking's switch could not be read (a Trucking restart): that is not "never switched On" - the
 * callers say the haulier invoices could not be read, rather than "shown here once Trucking has been switched on".
 */
async function truckingOpenForCaller(): Promise<boolean | null> {
  try {
    const state = await trucking._internalTruckingSwitchState({});
    return state.everOn ?? state.open;
  } catch (err) {
    log.warn(err, "invoicing: Trucking's switch not read");
    return null;
  }
}

/** What the caller sees of Trucking's haulier invoices and its rows in Expected. */
export type TruckingSight = "sees" | "hidden" | "unavailable";

/**
 * What the caller sees of Trucking in Accounts Payable and What we owe (lib/supplierCosts, seesTruckingConcept):
 * "sees", "hidden" when the caller does not see it, or "unavailable" when that turns on the company's switch and
 * the switch could not be read. A superadmin, and a role that never sees it, are not asked of Trucking. The page
 * is never failed for it.
 */
export async function truckingSight(role: string): Promise<TruckingSight> {
  if (seesTruckingConcept(role)) return "sees";
  if (!seesTruckingConcept(role, true)) return "hidden";
  const open = await truckingOpenForCaller();
  if (open === null) return "unavailable";
  return open ? "sees" : "hidden";
}
