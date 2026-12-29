import { shipments } from "~encore/clients";
import { personEmail } from "../../../lib/cockpitPeopleRules";
import { jobProfitAccess } from "../../../lib/jobProfitAccess";
import type { Actor } from "../../../lib/rbac";
import type { ShipmentListMoney } from "../interfaces/interfaces";
import { jobCostTotalsService } from "./jobCostTotals.service";

/**
 * Selling total, Total Buying Costs and Profit of a page of the Shipments list, as each job's Quote card shows them:
 * one batch, read when asked and never stored, so a cost line changed a moment ago is in it (fault 18). Many jobs'
 * profit side by side is what Job Profit shows, so the same people see it (owner's decision, 22 Dec 2026): managers of
 * every job, Sales of their own, nobody else.
 */
export async function shipmentListMoney(actor: Actor, shipmentIds: string[]): Promise<ShipmentListMoney> {
  const { scope, email } = await jobProfitAccess(actor);
  if (scope === "none" || (scope === "own" && !email)) return { scope: "none", items: [] };
  if (!shipmentIds.length) return { scope, items: [] };
  const { jobs } = await shipments._internalJobDates({ ids: shipmentIds });
  const own = personEmail(email);
  const seen = scope === "own" ? jobs.filter((j) => personEmail(j.salesPerson) === own) : jobs;
  return { scope, items: await jobCostTotalsService.forShipmentList(actor.companyID, seen.map(({ salesPerson: _salesPerson, ...dates }) => dates)) };
}
