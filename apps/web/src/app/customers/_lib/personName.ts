import { userByEmail, type PickableUser } from "@/lib/people";

/**
 * A person stored by e-mail, shown by their name where the app has it (owner decision, User Council
 * x4/S16, as the Sales Owner is): the e-mail while the users load, for a user without a name, or for
 * an address that is no user's (CDB#18).
 */
export function personName(stored: string | null | undefined, users: readonly PickableUser[]): string {
  const shown = (stored ?? "").trim();
  return userByEmail(shown, users)?.displayName.trim() || shown;
}
