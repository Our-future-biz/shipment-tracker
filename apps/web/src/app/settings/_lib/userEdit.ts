import { isAgentAccount } from "@/lib/agentAccount";
import type { ManagedUser, UpdateUserInput } from "@/hooks/useUserAdmin";

/** The edit dialog's fields as filled in; a cleared select is undefined. */
export interface UserEditValues {
  displayName?: string;
  role?: string;
  password?: string;
  departmentId?: string | null;
  branchId?: string | null;
  reportsToUserId?: string | null;
  agentCustomerId?: string | null;
}

/**
 * What an edit sends: only what was changed from the user as the dialog was opened with. Anything else
 * would be written over what a colleague changed meanwhile, and be checked again by the server: a
 * department, branch or manager gone since would refuse every other edit of the user. The same goes for
 * the role, refused even as the same value on one's own account and on superadmins.
 * `withPlacement`: the dialog offers the department, branch and Reports to (null unassigns).
 */
export function userChanges(target: ManagedUser, values: UserEditValues, withPlacement: boolean): UpdateUserInput {
  const input: UpdateUserInput = {};
  const displayName = values.displayName ?? "";
  if (displayName !== target.displayName) input.displayName = displayName;
  if (values.role !== undefined && values.role !== target.role) input.role = values.role;
  if (values.password) input.password = values.password;
  // An agent's account has its company, and no place in this one's departments and branches.
  if (isAgentAccount(target)) {
    if (values.agentCustomerId && values.agentCustomerId !== target.agentCustomerId) input.agentCustomerId = values.agentCustomerId;
    return input;
  }
  if (withPlacement) {
    for (const key of ["departmentId", "branchId", "reportsToUserId"] as const) {
      const value = values[key] ?? null;
      if (value !== (target[key] ?? null)) input[key] = value;
    }
  }
  return input;
}
