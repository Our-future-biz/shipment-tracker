import log from "encore.dev/log";
import { jobProfitAccess } from "../../../lib/jobProfitAccess";
import type { Actor } from "../../../lib/rbac";
import type { SalesPermissions } from "../interfaces/interfaces";
import { permissionsService } from "./permissions.service";

class SalesPermissionsService {
  /** Everything the signed-in user may do in Sales: what their role tells, and whose jobs Job Profit shows them. */
  async get(actor: Actor): Promise<SalesPermissions> {
    return { ...permissionsService.get(actor), jobProfit: await this.#jobProfit(actor) };
  }

  // The report asks the same rule itself. When the department can't be read just now the page is not
  // offered; everything else the flags say still holds.
  async #jobProfit(actor: Actor): Promise<SalesPermissions["jobProfit"]> {
    try {
      return (await jobProfitAccess(actor)).scope;
    } catch (err) {
      log.warn(err, "whose jobs Job Profit shows the user could not be told");
      return "none";
    }
  }
}

export const salesPermissionsService = new SalesPermissionsService();
