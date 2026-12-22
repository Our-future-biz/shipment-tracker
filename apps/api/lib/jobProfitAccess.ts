import { companyUserWithDepartment } from "./companyUsers";
import type { Actor } from "./rbac";
import { canManageSales, jobProfitScope, type JobProfitScope } from "./salesPolicy";

/**
 * Whose jobs Job Profit shows the caller (lib/salesPolicy jobProfitScope), and the e-mail their own
 * jobs name them by. Throws when their department can't be read: nothing is shown on a guess.
 */
export async function jobProfitAccess(actor: Actor): Promise<{ scope: JobProfitScope; email: string }> {
  // A manager is told by the role alone; a superadmin working as another company is no user of it.
  if (canManageSales(actor.role)) return { scope: "all", email: "" };
  const user = await companyUserWithDepartment(actor.userID);
  return { scope: jobProfitScope(actor.role, user?.department), email: user?.email ?? "" };
}
