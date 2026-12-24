import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { auth } from "~encore/clients";
import { USER_LOOKUP_UNAVAILABLE } from "../../../lib/companyUsers";

/**
 * The name the list keeps of who added or deleted a holiday, as they are named now. A superadmin working
 * as this company is found in their own. When it can't be read the write is refused, to be tried again,
 * rather than made with no name (as shipments' lib/userName does).
 */
export async function userNameOf(userId: string): Promise<string> {
  try {
    const { users } = await auth.userLookup({ ids: [userId], selfInOwnCompany: true });
    return users[0]?.name ?? "";
  } catch (err) {
    log.warn(err, "user name could not be looked up", { userId });
    throw APIError.unavailable(USER_LOOKUP_UNAVAILABLE);
  }
}
