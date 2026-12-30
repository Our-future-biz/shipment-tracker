// A person picked anywhere in the app is one of the company's users, recorded and shown by their
// e-mail (owner decision, 26 Oct 2026). Typing a name finds them; the e-mail is what is stored.
// The API refuses anything else (api/lib/personPick.ts).

import { AGENT_ROLE } from "./agentAccount";
import { fold } from "./fold";

export interface PickableUser {
  id: string;
  email: string;
  displayName: string;
  role?: string;
}

/**
 * The users offered where a person is picked or tagged (Test Council S4-Q4): not the warehouse
 * hands' accounts (role "warehouse", lib/warehouseHand). A hand picked as Person in Charge or Holiday
 * Cover was tagged in chat and bell lines they can never open - their account works in floor mode
 * only. They stay in the users list itself, so a stamp still shows who made it, and a hand already
 * stored somewhere is still shown by name. Nor the handling agents' accounts (lib/agentAccount): people of
 * other companies, who see the agent portal only.
 */
export const offeredUsers = <U extends PickableUser>(users: readonly U[]): U[] => users.filter((u) => u.role !== "warehouse" && u.role !== AGENT_ROLE);

/** The user `value` names by e-mail (any case); null for "" or anything that is not a user's e-mail. */
export function userByEmail<U extends PickableUser>(value: string | null | undefined, users: readonly U[]): U | null {
  const wanted = (value ?? "").trim().toLowerCase();
  return (wanted && users.find((u) => u.email.toLowerCase() === wanted)) || null;
}

/** The e-mail of the user `value` names, by e-mail or (an old record) by the full name only they have; "" for anybody else. */
export function companyPersonEmail(value: string | null | undefined, users: readonly PickableUser[]): string {
  const byEmail = userByEmail(value, users);
  if (byEmail) return byEmail.email;
  const wanted = fold((value ?? "").trim());
  const named = wanted ? users.filter((u) => fold(u.displayName.trim()) === wanted) : [];
  return named.length === 1 ? named[0]!.email : "";
}

/**
 * The owner of the quote a shipment's costs came from, as the shipment's page shows them: whoever the shipment names as
 * its own Sales Person, though they have left since (or are a superadmin, no user of the company); anybody else only
 * while they are a user of the company, "" once they have left.
 */
export function quoteOwnerShown(owner: string | null | undefined, salesPerson: string | null | undefined, users: readonly PickableUser[]): string {
  const named = (owner ?? "").trim();
  if (named && named.toLowerCase() === (salesPerson ?? "").trim().toLowerCase()) return named;
  return companyPersonEmail(named, users);
}

/** A stored value that is not empty and is no user's e-mail: an old name or free text to be picked again. */
export function isUnlinkedPerson(value: string | null | undefined, users: readonly PickableUser[]): boolean {
  return !!(value ?? "").trim() && !userByEmail(value, users);
}

/**
 * Why a person named on a job has to be picked again, or null: no user, or a warehouse account, which can't open the job.
 * `stamped`: they are who did something, on a day - that stands, whatever account they have now.
 */
export function personTrouble(value: string | null | undefined, users: readonly PickableUser[], stamped = false): string | null {
  if (isUnlinkedPerson(value, users)) return "is not a user";
  return !stamped && userByEmail(value, users)?.role === "warehouse" ? "has a warehouse account, which can't open this" : null;
}

/** Whether the user fits what was typed: every word in their name or e-mail, ignoring case and accents. */
export function userMatches(user: PickableUser, typed: string): boolean {
  const haystack = fold(`${user.displayName} ${user.email}`);
  return fold(typed)
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word));
}

/** The users a picker lists, in its order: by name, then e-mail (Czech order). Warehouse and agents' accounts are not offered (offeredUsers). */
export function sortedUsers<U extends PickableUser>(users: readonly U[]): U[] {
  return offeredUsers(users).sort(
    (a, b) =>
      (a.displayName || a.email).localeCompare(b.displayName || b.email, "cs", { sensitivity: "base" }) ||
      a.email.localeCompare(b.email),
  );
}

/**
 * The warning before a person becomes a warehouse account while jobs or master jobs still name them, or null when none
 * does. Said in its own words: they stay a user, so Shipments → Managers does not mark their jobs as it does after a
 * deactivation (lib/managerActions handledByWarning).
 */
export function warehouseRoleWarning(count: { handledBy: number; covers: number; masterHandledBy?: number; masterCovers?: number }): string | null {
  const of = (n: number | undefined, what: string, field: string) => (n ? `${n} ${what}${n === 1 ? "" : "s"} in ${field}` : "");
  const named = [
    of(count.handledBy, "active job", "Handled By"),
    of(count.covers, "active job", "Holiday Cover"),
    of(count.masterHandledBy, "master job", "Handled By"),
    of(count.masterCovers, "master job", "Holiday Cover"),
  ].filter(Boolean);
  if (!named.length) return null;
  return `This person is named on ${named.join(", ")}. A warehouse account cannot open them: a manager names somebody else there`;
}
