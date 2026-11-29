import { APIError } from "encore.dev/api";
import { normaliseName } from "./personName";
import { WAREHOUSE_ROLE } from "./warehouseRole";

export { normaliseName };

// A person picked anywhere in the app (person in charge, holiday cover, sales owner, …) is a user
// of the company, recorded by their e-mail. These pure helpers turn what a request or an old record
// holds into that e-mail, or refuse it. lib/companyUsers.ts loads the users.

export interface CompanyUser {
  id: string;
  email: string;
  displayName: string;
  /** The user's role (lib/rbac), when the list was loaded with it: companyUsers() carries it. */
  role?: string;
}

/** A user's e-mail as a picked person is stored: trimmed, lower case. */
export const storedEmail = (email: string): string => email.trim().toLowerCase();

/** The user `value` names by e-mail (any case); null when it is not a user's e-mail. */
export function userByEmail(value: string, users: CompanyUser[]): CompanyUser | null {
  const wanted = storedEmail(value);
  return (wanted && users.find((u) => u.email === wanted)) || null;
}

/**
 * The one user an old free-typed value means: their e-mail, display name or the part of the e-mail
 * before the @ (without regard to case or accents). Null when it fits nobody or more than one user:
 * a wrong guess would put somebody else's name on the record.
 *
 * Never a warehouse account, as requireUserEmail refuses one: a value that means a hand is left
 * unmatched, like a name nobody fits. A hand still counts among the users a name fits, so a name a
 * hand shares with one office user stays unmatched too: hands were plain users before the role
 * existed, so the old record may have meant the hand.
 */
export function matchUser(value: string, users: CompanyUser[]): CompanyUser | null {
  const pickable = (user: CompanyUser | null | undefined): CompanyUser | null => (user && user.role !== WAREHOUSE_ROLE ? user : null);
  const byEmail = userByEmail(value, users);
  if (byEmail) return pickable(byEmail);
  const wanted = normaliseName(value);
  if (!wanted) return null;
  const matches = users.filter((u) => [u.displayName, u.email, u.email.split("@")[0]!].some((n) => normaliseName(n) === wanted));
  return matches.length === 1 ? pickable(matches[0]) : null;
}

/**
 * The e-mail to store for a picked person: "" for nobody, else the e-mail of a user of the company
 * (lower-cased). Anything else is refused, naming the field - a warehouse account too (Test Council
 * S4-Q4): it works in floor mode only, so a hand picked as Person in Charge or Holiday Cover was
 * tagged in chat and bell lines it can never open. The web does not offer them either (apps/web
 * lib/people.ts, offeredUsers); this is the same rule on the server.
 */
export function requireUserEmail(value: string | null | undefined, label: string, users: CompanyUser[]): string {
  const raw = (value ?? "").trim();
  if (!raw) return "";
  const user = userByEmail(raw, users);
  if (!user) throw APIError.invalidArgument(`${label}: pick a user of the company (by e-mail)`);
  if (user.role === WAREHOUSE_ROLE) {
    throw APIError.invalidArgument(`${label}: ${user.displayName || user.email} has a warehouse account, which works in the warehouse only - pick another user of the company`);
  }
  return user.email;
}
