import log from "encore.dev/log";
import { holidays } from "~encore/clients";
import { asCompany } from "../../../lib/internalCall";
import type { Actor } from "../../../lib/rbac";
import type { ConsignmentScope } from "../interfaces/interfaces";
import { FIGURES_SHARED_SECONDS } from "../lib/managersLimits";
import { SharedReads } from "../lib/sharedReads";
import { lastEventId } from "../repositories/event.repository";
import { consignmentService, type JudgedInWork } from "./consignment.service";

// The consignments in work, judged once for the Cockpit, the Approvals and the Team tab of everybody in the company
// (Owl Council 4, K33 (a)): at most 30 seconds old, and never older than the last change in Trucking or
// of the company's holidays, which move its working days. Who handles a job
// is not in it: that is read from Shipments each time (managersTeam.service withPeople).

/** One read with a part missing is not given to the next request: that one may get it all. */
const whole = (j: JudgedInWork): boolean => j.holidaysKnown && j.claimsKnown && j.stopDaysKnown && ![...j.screenings.values()].includes("unread");
const shared = new SharedReads<JudgedInWork>(FIGURES_SHARED_SECONDS, whole);

function ofScope(all: JudgedInWork, scope: ConsignmentScope | undefined): JudgedInWork {
  if (!scope) return all;
  const judged = all.judged.filter((j) => j.item.scope === scope);
  const own = new Set(judged.map((j) => j.item.id));
  return { ...all, judged, ltlWithoutHub: all.ltlWithoutHub.filter((id) => own.has(id)), coverUnchecked: all.coverUnchecked.filter((id) => own.has(id)) };
}

/** What the figures hang on: Trucking's last event and the last change of the holidays. Unread, a changed holiday shows after the 30 seconds. */
async function lastChange(companyId: string): Promise<string> {
  const [event, holiday] = await Promise.all([
    lastEventId(companyId),
    holidays._internalHolidaysLastChange(asCompany(companyId)).then(
      (r) => r.at,
      (err: unknown) => {
        log.warn(err, "trucking: when the company's holidays last changed could not be read");
        return "";
      },
    ),
  ]);
  return `${event}|${holiday}`;
}

/** `at`: when it was read, which the page says as "Updated". */
export async function sharedInWork(actor: Actor, scope?: ConsignmentScope, now = new Date()): Promise<JudgedInWork & { at: Date }> {
  const { value, at } = await shared.read(actor.companyID, await lastChange(actor.companyID), () => consignmentService.judgedInWork(actor), now);
  return { ...ofScope(value, scope), at };
}

/** For the tests. */
export const forgetInWork = (): void => shared.clear();
