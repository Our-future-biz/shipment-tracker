import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { auth } from "~encore/clients";
import { colleaguesAmong } from "./agentRole";
import type { ServiceActor } from "./outbox/serviceIdentity";
import { storedEmail, type CompanyUser } from "./personPick";

export { matchUser, normaliseName, requireUserEmail, storedEmail, userByEmail, type CompanyUser } from "./personPick";

/**
 * The live (non-system) users of the caller's company, with their roles: requireUserEmail refuses a
 * warehouse account by it. Without the handling agents' accounts, here and below: they are people of
 * other companies, never picked, tagged or told anything. Throws when they can't be loaded.
 *
 * `as`: read as the company's service identity, for what an account does that may not read the users itself (a handling agent's).
 */
export async function companyUsers(as?: ServiceActor): Promise<CompanyUser[]> {
  const { users } = await (as ? auth.usersList({ authData: as }) : auth.usersList());
  return colleaguesAmong(users).map((u) => ({ id: u.id, email: storedEmail(u.email), displayName: u.displayName, role: u.role }));
}

/** The same users with their roles, for who may be told something; `as` as above. Throws when they can't be loaded. */
export async function companyUsersWithRoles(as?: ServiceActor): Promise<(CompanyUser & { role: string })[]> {
  const { users } = await (as ? auth.usersList({ authData: as }) : auth.usersList());
  return colleaguesAmong(users).map((u) => ({ id: u.id, email: storedEmail(u.email), displayName: u.displayName, role: u.role }));
}

/**
 * The same users with who each reports to (Settings → Users, "Reports to": a manager's or an admin's
 * id, null for nobody), for "My reports" on Shipments → Managers. Throws when they can't be loaded.
 */
export async function companyUsersWithReportsTo(): Promise<(CompanyUser & { reportsToUserId: string | null })[]> {
  const { users } = await auth.usersList();
  return colleaguesAmong(users).map((u) => ({ id: u.id, email: storedEmail(u.email), displayName: u.displayName, reportsToUserId: u.reportsToUserId }));
}

/** A user of the company with the name of their department (Settings → Users), null for none; null when there is no such user. Throws when it can't be loaded. */
export async function companyUserWithDepartment(userId: string): Promise<{ email: string; department: string | null } | null> {
  const { users } = await auth.usersList();
  const user = users.find((u) => u.id === userId);
  if (!user) return null;
  if (!user.departmentId) return { email: user.email, department: null };
  const { departments } = await auth.departmentList();
  return { email: user.email, department: departments.find((d) => d.id === user.departmentId)?.name ?? null };
}

export const USER_LOOKUP_UNAVAILABLE = "Who you are could not be read just now — try again in a moment";

/**
 * The e-mail of the user `userId` (the signed-in one, typically: who created or decided something) as it
 * is stored. A user of the company the request works in - or the signed-in user themself, found in their
 * own company when a superadmin works as another one (auth selfInOwnCompany).
 *
 * "" only when there is no such user. When the lookup fails it throws unavailable: a write that records
 * who approved or created something must not record nobody because auth did not answer - it is refused,
 * to be tried again. A caller that only shows something catches.
 */
export async function userEmailOf(userId: string): Promise<string> {
  if (!userId) return "";
  let found: { id: string; email: string }[];
  try {
    ({ users: found } = await auth.userLookup({ ids: [userId], selfInOwnCompany: true }));
  } catch (err) {
    log.warn(err, "user e-mail could not be looked up");
    throw APIError.unavailable(USER_LOOKUP_UNAVAILABLE);
  }
  return storedEmail(found.find((u) => u.id === userId)?.email ?? "");
}
