import { APIError, api, type Query } from "encore.dev/api";
import { requireRole } from "../../../lib/rbac";
import type { ConsignmentScope } from "../interfaces/interfaces";
import type { TruckingCockpitSignal, TruckingManagersCockpit, TruckingManagersResult } from "../interfaces/managers.interfaces";
import { COCKPIT_SIGNALS } from "../lib/managersCockpit";
import { requireManager } from "../lib/roles";
import { truckingManagersCockpitService } from "../services/managersCockpit.service";
import { truckingManagersResultService } from "../services/managersResult.service";

interface TruckingManagersCockpitRequest {
  /** FTL or LTL; both when left out */
  scope?: Query<string>;
  /** A signal tile: the two cards hold only its rows. The tiles are counted as without it. */
  signal?: Query<string>;
  /** Only the consignments of the jobs this person is the Handled By of: their key on the Team tab (their user id), never an e-mail; "nobody" for those nobody handles */
  person?: Query<string>;
  /** Only this customer's consignments (its Customer Database id) */
  customer?: Query<string>;
}

const SCOPES: readonly ConsignmentScope[] = ["FTL", "LTL"];

/** The one of `values` asked for; undefined when nothing was asked. An unknown one is refused, never read as "all". */
function oneOf<T extends string>(name: string, values: readonly T[], asked: string | undefined): T | undefined {
  if (asked === undefined) return undefined;
  const found = values.find((v) => v === asked);
  if (!found) throw APIError.invalidArgument(`${name} must be one of ${values.join(", ")}`);
  return found;
}

// Trucking → Managers, the Cockpit tab (Council Outlay 16, step 2): what Trucking needs from a manager
// today. Read only; for superadmins, admins and managers. The page asks every minute.
export const truckingManagersCockpit = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/managers-cockpit" },
  async ({ scope, signal, person, customer }: TruckingManagersCockpitRequest): Promise<{ cockpit: TruckingManagersCockpit }> => {
    const actor = requireRole();
    requireManager(actor.role, "open Trucking → Managers");
    const narrowed = { scope: oneOf("scope", SCOPES, scope), signal: oneOf<TruckingCockpitSignal>("signal", COCKPIT_SIGNALS, signal) ?? null, person: person?.trim().toLowerCase() || null, customer: customer?.trim() || null };
    return { cockpit: await truckingManagersCockpitService.cockpit(actor, narrowed) };
  },
);

// How the last 7 days went (Owl Council 4, K28): the Cockpit's result line, apart from the Cockpit because it changes by the
// day and is not worth reading every minute. Read only; for superadmins, admins and managers.
export const truckingManagersResult = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/managers-result" },
  async (): Promise<{ result: TruckingManagersResult }> => {
    const actor = requireRole();
    requireManager(actor.role, "open Trucking → Managers");
    return { result: await truckingManagersResultService.lastDays(actor.companyID) };
  },
);
