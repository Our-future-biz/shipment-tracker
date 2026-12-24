import log from "encore.dev/log";
import { auth } from "~encore/clients";

/** The name recorded for a user: the display name, the e-mail when there is none. */
export function nameOf(user: { displayName: string; email: string }): string {
  return user.displayName || user.email || "";
}

/**
 * Display names of everyone in the caller's company, by user id. Users live in the auth
 * service, which no other database can join against, so they are resolved in one call and
 * mapped in memory. An unresolvable user must not fail the request: callers get "" (or their
 * own placeholder) for them, and the failure is logged.
 */
export async function userNames(): Promise<Map<string, string>> {
  try {
    const { users } = await auth.usersList();
    return new Map(users.map((u) => [u.id, nameOf(u)]));
  } catch (err) {
    log.warn(err, "user names could not be loaded");
    return new Map();
  }
}

/**
 * Live users of the caller's company among `ids`, with their current role, by id. One small
 * call (not the whole company). Unknown or deactivated users are missing from the map; a
 * failed call is logged and gives an empty map. The signed-in user themself is found too when a
 * superadmin works as another company (in their own company): the names stamp who did something.
 */
export async function userRefs(
  ids: string[],
  /** Who the call is made as when the request has no app user (Trucking's haulier portal) */
  as?: { userID: string; companyID: string; role: string },
): Promise<Map<string, { name: string; email: string; role: string }>> {
  const wanted = [...new Set(ids.filter(Boolean))];
  if (!wanted.length) return new Map();
  try {
    const { users } = await auth.userLookup({ ids: wanted, selfInOwnCompany: true }, as ? { authData: as } : undefined);
    return new Map(users.map((u) => [u.id, { name: u.name, email: u.email, role: u.role }]));
  } catch (err) {
    log.warn(err, "users could not be looked up");
    return new Map();
  }
}

// The most ids one look-up takes (auth/_internalUserLookup).
const LOOKUP_MAX = 200;

/**
 * Who a record names as having done something (who issued an invoice): the company's users among `ids`, those who were
 * deactivated since too, and the superadmins who worked as the company. Any number of ids. An id that is none of these
 * is missing from the map; a failed call is logged and leaves its ids out.
 */
export async function stampRefs(ids: readonly string[]): Promise<Map<string, { name: string; email: string }>> {
  const wanted = [...new Set(ids.filter(Boolean))];
  const out = new Map<string, { name: string; email: string }>();
  for (let i = 0; i < wanted.length; i += LOOKUP_MAX) {
    try {
      const { users } = await auth.userLookup({ ids: wanted.slice(i, i + LOOKUP_MAX), orSuperadmin: true, withDeactivated: true });
      for (const u of users) out.set(u.id, { name: u.name, email: u.email });
    } catch (err) {
      log.warn(err, "who did something could not be looked up");
    }
  }
  return out;
}
