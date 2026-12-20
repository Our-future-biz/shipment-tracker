import log from "encore.dev/log";
import { shipments } from "~encore/clients";
import { personEmail } from "../../../lib/cockpitPeopleRules";
import { companyUsers } from "../../../lib/companyUsers";

/**
 * The users in Handled By on these road jobs, by id, to be told of a manager's answer (Owl Council 4, step 4). Told
 * beside the one who booked it. Null when Shipments or the users cannot be read now (logged): the answer is given all
 * the same, and says so (answerOf: handlersUnread), so the Answered list shows that Handled By was not told.
 */
export async function handlersOfJobs(shipmentIds: readonly string[]): Promise<string[] | null> {
  const ids = [...new Set(shipmentIds)];
  if (!ids.length) return [];
  try {
    const { shipments: jobs } = await shipments._internalShipmentBasics({ ids });
    const emails = new Set(jobs.map((j) => personEmail(j.personInCharge)).filter(Boolean));
    if (!emails.size) return [];
    return (await companyUsers()).filter((u) => emails.has(u.email)).map((u) => u.id);
  } catch (err) {
    log.warn("trucking: the jobs' Handled By was not read for a manager's answer; the answer says they were not told", { error: err instanceof Error ? err.message : String(err) });
    return null;
  }
}
