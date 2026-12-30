import log from "encore.dev/log";
import { auth } from "~encore/clients";

// The most ids one look-up takes (auth/_internalUserLookup).
const LOOKUP_MAX = 200;
/** The domain of the app's own service identities: no person has an address there (auth SYSTEM_EMAIL_DOMAIN). */
const SYSTEM_EMAIL_DOMAIN = "@system.invalid";
/** Who a message the app wrote itself is from, in a chat and in the bell. */
export const APP_AUTHOR_NAME = "Shipment Tracker";

/**
 * `names` (lib/userNames userNames: the company's own users) with those of `ids` added who did something here and are not
 * on that list: a superadmin who worked as this company, though their account is in their own, and a colleague whose
 * account was deactivated since. Nothing is asked while the company's list names everybody. A failed look-up is logged
 * and leaves them out, as userNames does. Trucking's service identity keeps its own words - unless `systemName` says
 * what the app's service identity is called here.
 */
export async function withSuperadminNames(names: ReadonlyMap<string, string>, ids: readonly (string | null | undefined)[], systemName?: string): Promise<Map<string, string>> {
  const all = new Map(names);
  const missing = [...new Set(ids.filter((id): id is string => !!id && !all.has(id)))];
  try {
    for (let i = 0; i < missing.length; i += LOOKUP_MAX) {
      const { users } = await auth.userLookup({ ids: missing.slice(i, i + LOOKUP_MAX), orSuperadmin: true, withDeactivated: true });
      for (const u of users) {
        if (!u.email.trim().toLowerCase().endsWith(SYSTEM_EMAIL_DOMAIN)) all.set(u.id, u.name);
        else if (systemName) all.set(u.id, systemName);
      }
    }
  } catch (err) {
    log.warn(err, "names not on the company's list could not be looked up");
  }
  return all;
}
